// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 260 — spawns the real producer once per single-cause fixture: one sealing child, one real plugin install, then the built CLI's os audit verify once per fixture: untouched, beside plugins that cannot be composed (with and without a registered signer), tampered, plugin removed (live, human and offline bundle), plugin installed instead of configured (untouched, tampered and disabled), a package on a deployment with no config (untouched and tampered), a host of the platform's own plugins, a hook held back, a checkpoint that names no object, a signer that cannot be resolved and an init that throws; then --expect-signer in a group of its own: two hosts with a plugin that may register a signer, untouched and tampered, and a statement this run contradicts, each way; slowest CI reading 200.85 s (scheduled run 51840539085) x 1.25, rounded up; the 90 before named no CI reading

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
 *      local key;
 *   5. a host with plugins this boot cannot compose (one that depends on the
 *      running auth plugin, the AI plugin only `os serve` adds) names each.
 *      With a registered signer the rest is checked under it; with none the
 *      signer is not known, and there is no verdict, pass or fail (exit 2);
 *   6. a plugin whose `init()` throws leaves no verdict (exit 2, named);
 *   7. the composed plugin never starts, a row write it issues is refused and
 *      reported, and the database file is unchanged;
 *   8. the same plugin installed with `os plugin install` is checked as one of
 *      the config is, and once it is disabled the signer is not known (exit 2);
 *   9. a stored checkpoint that names no object is counted, and the run does
 *      not pass (exit 2, or 1 when something it judged failed too);
 *  10. an installed package that could not be read is named, and one that a
 *      deployment with no project config serves is checked;
 *  11. a host with no signer that lists the platform's own plugins gets its
 *      verdict from the local key; one whose own plugin hooks a phase this run
 *      does not reach does not (exit 2);
 *  12. `--expect-signer` states the signer. With `local`, a host with a disabled
 *      installed plugin and one whose own plugin hooks such a phase get their
 *      verdict (exit 0, then 1), and a registered signer is refused (exit 2);
 *      with `registered`, a run that holds none gives no verdict (exit 2). A
 *      verdict under the local key without the flag says the key was assumed.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { MANIFEST_FILENAME, computeIntegrity, createTarGz, type ArchiveFile } from '../../utils/osplugin.js';

// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/runtime';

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

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

const run = (cwd: string, args: string[], env: Record<string, string | undefined> = {}): Promise<Run> =>
  cli(cwd, ['audit', 'verify', ...args], env);

function cli(cwd: string, args: string[], env: Record<string, string | undefined>): Promise<Run> {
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

const doc = (r: Run): any => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`no JSON document (exit ${r.code})\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(-2000)}`);
  }
};

const dirs: string[] = [];
let sealed: string;
let hashes: { before: string; after: string };
let started: string;
let boundSigner: unknown;
/** What the `--expect-signer` cases run over: the host, its sealed database, a copy with a row changed, and the keys a signer pins. */
let stated: { host: string; db: string; tampered: string; pins: string };
const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');
const runs = {} as Record<
  | 'untouched' | 'partialSigned' | 'partial' | 'leftOutHuman' | 'brokenInit' | 'brokenSigner' | 'removed' | 'removedHuman' | 'removedOffline'
  | 'install' | 'installed' | 'installedTampered' | 'disable' | 'disabled' | 'unnamedHuman' | 'tampered'
  | 'bare' | 'bareTampered' | 'standard' | 'lateHook',
  Run
>;

/** A plugin as an unsigned `.osplugin`: the ledger's, or one with the given module. */
function artifact(dir: string, id = 'com.example.os44794.ledger', module = `${PLUGIN}\nexport default ledgerPlugin();\n`): string {
  const text = (t: string) => new TextEncoder().encode(t);
  const files: ArchiveFile[] = [{ path: 'dist/index.mjs', data: text(module) }];
  const manifest = {
    id, version: '1.0.0', name: 'Fixture plugin', type: 'plugin', runtime: 'node', packaging: 'bundled',
    integrity: computeIntegrity(files),
  };
  const path = join(dir, `${id}.osplugin`);
  writeFileSync(path, createTarGz([...files, { path: MANIFEST_FILENAME, data: text(JSON.stringify(manifest)) }]));
  return path;
}

function project(config: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-44794-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'ledger-plugin.mjs'), PLUGIN);
  if (config !== null) writeFileSync(join(dir, 'objectstack.config.ts'), config);
  return dir;
}

/** The ledger's object as an installed package: its record in the home's install ledger. */
function installPackage(home: string): void {
  const id = 'com.example.os44794.pkg';
  const manifest = {
    id, name: 'os44794_pkg', version: '1.0.0', type: 'app', namespace: 'os44794',
    objects: [{
      name: LEDGER,
      label: 'Package ledger',
      systemFields: false,
      fields: {
        id: { type: 'text' }, created_at: { type: 'datetime' }, tenant_id: { type: 'text' }, action: { type: 'text' }, payload: { type: 'textarea' },
      },
      lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields: ['payload'] } },
    }],
  };
  mkdirSync(join(home, 'installed-packages'), { recursive: true });
  writeFileSync(join(home, 'installed-packages', `${id}.json`), JSON.stringify({
    packageId: id, versionId: '1.0.0', manifestId: id, version: '1.0.0', manifest,
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  }));
}

/**
 * A host with no signer of its own: the ledger's plugin beside plugins of the
 * platform, two of which (`AppPlugin`, `KnowledgeTursoPlugin`) hook a phase a
 * check does not reach in their `init()`.
 */
function standardHost(): string {
  const dir = project(
    "import { AppPlugin } from '@objectstack/runtime';\n"
      + "import { KnowledgeTursoPlugin } from '@objectstack/knowledge-turso';\n"
      + "import { SharingServicePlugin } from '@objectstack/plugin-sharing';\n"
      + "import { ledgerPlugin } from './ledger-plugin.mjs';\n"
      + "const app = new AppPlugin({ manifest: { id: 'com.example.os44794.app', name: 'app', version: '1.0.0', type: 'app', namespace: 'osapp' } });\n"
      + "export default { requires: ['auth', 'knowledge'], plugins: [app, new KnowledgeTursoPlugin(), new SharingServicePlugin(), ledgerPlugin()] };\n",
  );
  mkdirSync(join(dir, 'node_modules'));
  symlinkSync(join(CLI_ROOT, 'node_modules', '@objectstack'), join(dir, 'node_modules', '@objectstack'), 'dir');
  return dir;
}

beforeAll(async () => {
  if (!existsSync(BUILT_COMMAND)) {
    throw new Error(`packages/cli is not built: ${BUILT_COMMAND} does not exist. Run: pnpm exec turbo run build --filter=@objectstack/cli`);
  }
  const host = project("import { ledgerPlugin } from './ledger-plugin.mjs';\nexport default { plugins: [ledgerPlugin()] };\n");
  // The same deployment after the plugin left its config.
  const removed = project('export default { plugins: [] };\n');
  // Two plugins this boot cannot compose, beside the ledger's: neither declares a ledger.
  const partial = project(
    "import { ledgerPlugin, signInPlugin } from './ledger-plugin.mjs';\n"
      + "export default { requires: ['auth', 'ai'], plugins: [signInPlugin(), ledgerPlugin()] };\n",
  );
  // The ledger's own plugin is the one that cannot be composed.
  const leftOut = project(
    "import { ledgerPlugin } from './ledger-plugin.mjs';\n"
      + "export default { plugins: [ledgerPlugin(['com.example.os44794.absent'])] };\n",
  );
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
  started = join(host, 'started.marker');
  const before = sha(db);
  const pins = join(host, 'untouched.proof.json');
  runs.untouched = await run(host, [...url, '--json', '--out', pins], { FIXTURE_STARTED: started, FIXTURE_WRITES: '1' });
  hashes = { before, after: sha(db) };
  boundSigner = JSON.parse(readFileSync(pins, 'utf8')).signer;
  const servedAuth = { OS_AUTH_SECRET: '4479'.repeat(16) };
  runs.partialSigned = await run(partial, [...url, '--json'], { ...servedAuth, FIXTURE_SIGNER_PINS: pins });
  runs.leftOutHuman = await run(leftOut, url);
  runs.brokenInit = await run(host, [...url, '--json'], { FIXTURE_BROKEN_INIT: '1' });
  runs.brokenSigner = await run(host, [...url, '--json'], { FIXTURE_BROKEN_SIGNER: '1' });
  // An installed package whose record is torn, in a home of its own.
  const tornHome = join(removed, 'home');
  mkdirSync(join(tornHome, 'installed-packages'), { recursive: true });
  writeFileSync(join(tornHome, 'installed-packages', 'com.example.torn.json'), '{"manifestId": "com.exa');
  runs.removed = await run(removed, [...url, '--json', '--out', bundle], { OS_HOME: tornHome });
  runs.removedHuman = await run(removed, url);
  runs.removedOffline = await run(removed, ['--bundle', bundle, '--trusted-key', 'f'.repeat(64), '--json']);

  // The same plugin, installed with `os plugin install` and in no config.
  const installed = project('export default { plugins: [] };\n');
  const home = { OS_HOME: join(installed, 'home') };
  runs.install = await cli(installed, ['plugin', 'install', artifact(installed), '--trust-unsigned', '--json'], home);
  runs.installed = await run(installed, [...url, '--json'], home);

  // `os start` alone: no config and no artifact, and a package installed into it.
  const bare = project(null);
  const bareHome = { OS_HOME: join(bare, 'home') };
  installPackage(bareHome.OS_HOME);
  runs.bare = await run(bare, [...url, '--json'], bareHome);

  runs.standard = await run(standardHost(), [...url, '--json'], servedAuth);
  runs.lateHook = await run(host, [...url, '--json'], { FIXTURE_LATE_HOOK: '1' });

  const withoutName = (file: string) => {
    const store = new Database(file);
    try {
      const [first] = store.prepare('SELECT * FROM sys_audit_checkpoint').all() as Array<Record<string, unknown>>;
      const row = { ...first, id: 'cp_unnamed', sequence: 1000, sealed_object: Buffer.from(LEDGER) };
      store.prepare(`INSERT INTO sys_audit_checkpoint (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
    } finally {
      store.close();
    }
  };
  const odd = join(host, 'odd.db');
  copyFileSync(db, odd);
  stated = { host, db: join(host, 'stated.db'), tampered: join(host, 'stated-tampered.db'), pins };
  copyFileSync(db, stated.db);
  withoutName(odd);
  runs.unnamedHuman = await run(host, ['--database-url', `file:${odd}`]);

  const hot = new Database(db);
  try {
    hot.prepare(`UPDATE ${LEDGER} SET payload = 'changed' WHERE id = 'p1'`).run();
    hot.prepare(`DELETE FROM ${LEDGER} WHERE id = 'p2'`).run();
  } finally {
    hot.close();
  }
  copyFileSync(db, stated.tampered);
  runs.installedTampered = await run(installed, [...url, '--json'], home);
  runs.disable = await cli(installed, ['plugin', 'disable', 'com.example.os44794.ledger', '--json'], home);
  runs.disabled = await run(installed, url, home);
  runs.bareTampered = await run(bare, [...url, '--json'], bareHome);
  runs.partial = await run(partial, [...url, '--json'], servedAuth);
  withoutName(db);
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
    expect(doc(runs.untouched)).toMatchObject({
      signer: 'local',
      notComposed: [],
      report: { ok: true, objects: [LEDGER, 'sys_audit_log'], unchecked: [], unnamed_checkpoints: 0, faults: [], rows: [] },
    });
    // Nobody stated the signer, so the report says which one it assumed.
    expect(doc(runs.untouched).signerNote).toContain('--expect-signer registered');
    expect(doc(runs.untouched).report.totals.unmodified).toBe(3);
    expect(boundSigner).toBe('local');
    expect(runs.untouched.code).toBe(0);
  });

  it('1b. that run read only: the plugin did not start, its row write was refused and reported, and the database file is byte-identical', () => {
    expect(existsSync(started)).toBe(false);
    expect(doc(runs.untouched).guardNote).toContain(`delete() on ${LEDGER}`);
    expect(hashes.after).toBe(hashes.before);
  });

  const leftOutOfPartial = [expect.stringContaining('The AI plugin'), expect.stringContaining("'com.example.os44794.sign-in'")];

  it('1c. beside plugins this boot cannot compose, the rest is checked under the signer the host registers, and says so, exit 0', () => {
    expect(doc(runs.partialSigned)).toMatchObject({ signer: 'registered', signerNote: null, report: { ok: true, unchecked: [], faults: [], rows: [] } });
    expect(doc(runs.partialSigned).report.objects).toEqual(expect.arrayContaining([LEDGER, 'sys_audit_log']));
    expect(doc(runs.partialSigned).notComposed).toEqual(leftOutOfPartial);
    expect(runs.partialSigned.code).toBe(0);
  });

  it('1d. with none registered there the signer is not known: no verdict, not even over changed rows, exit 2', () => {
    expect(doc(runs.partial)).toEqual({
      error: 'signer_unknown',
      message: expect.stringContaining('the signer is not known'),
      notComposed: leftOutOfPartial,
      mayRegisterSigner: leftOutOfPartial,
      installedPlugins: { file: expect.stringContaining('plugin-installations'), recorded: 0 },
    });
    // The way out for each kind stands under the list.
    expect(doc(runs.partial).message).toContain('list the AI plugin that `os serve` adds in `plugins` of the config');
    expect(runs.partial.code).toBe(2);
  });

  it('1e. in text too, naming the plugin left out: here the ledger\'s own, over an untouched ledger, exit 2', () => {
    expect(runs.leftOutHuman.stdout).toContain('Not checked: the signer is not known.');
    expect(runs.leftOutHuman.stdout).toContain("'com.example.os44794.absent'");
    expect(runs.leftOutHuman.stdout).not.toContain('verifies');
    expect(runs.leftOutHuman.code).toBe(2);
  });

  it('2. a changed row reads modified and a deleted row missing, exit 1, with a checkpoint that names no object beside them', () => {
    const { report } = doc(runs.tampered);
    expect(report).toMatchObject({ ok: false, unnamed_checkpoints: 1 });
    expect(report.rows.map((r: any) => [r.object, r.row, r.verdict])).toEqual([[LEDGER, 'p1', 'modified'], [LEDGER, 'p2', 'missing']]);
    expect(runs.tampered.code).toBe(1);
  });

  it('3. the plugin taken out of the config: its ledger is reported as not checked, exit 2', () => {
    expect(doc(runs.removed).report).toMatchObject({ ok: false, objects: ['sys_audit_log'], unchecked: [LEDGER], faults: [], rows: [] });
    expect(runs.removed.code).toBe(2);
    expect(doc(runs.removed).installedPackages.notRead).toEqual([expect.objectContaining({ file: 'com.example.torn.json', reason: 'unreadable_file' })]);
    expect(runs.removedHuman.stdout).toContain(`NOT checked: ${LEDGER}.`);
    expect(runs.removedHuman.stdout).toContain('Signer: the local signing key');
    expect(runs.removedHuman.stdout).toContain('--expect-signer registered');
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

  it('6. a plugin whose init() throws: no verdict, the cause named, exit 2', () => {
    expect(doc(runs.brokenInit)).toMatchObject({ error: 'boot_failed', message: expect.stringContaining('the licence server did not answer') });
    expect(runs.brokenInit.code).toBe(2);
  });

  it('7. the same plugin installed with `os plugin install`: its ledger is checked as one of the config is, exit 0, then 1', () => {
    expect(runs.install.code, runs.install.stdout + runs.install.stderr).toBe(0);
    expect(doc(runs.installed)).toMatchObject({ signer: 'local', notComposed: [], report: { ok: true, unchecked: [], rows: [] } });
    expect(doc(runs.installed).report.objects).toContain(LEDGER);
    expect(runs.installed.code).toBe(0);
    expect(doc(runs.installedTampered).report.rows.map((r: any) => [r.object, r.row, r.verdict])).toEqual([[LEDGER, 'p1', 'modified'], [LEDGER, 'p2', 'missing']]);
    expect(runs.installedTampered.code).toBe(1);
  });

  it('7b. disabled there, it is named with the file that records it, and the signer is not known: no verdict, exit 2', () => {
    expect(runs.disable.code, runs.disable.stdout + runs.disable.stderr).toBe(0);
    expect(runs.disabled.stdout).toMatch(/Installed plugins: 1 recorded in .*plugin-installations/);
    expect(runs.disabled.stdout).toContain('Not checked: the signer is not known.');
    expect(runs.disabled.stdout).toContain('Installed plugin com.example.os44794.ledger@1.0.0 is disabled.');
    expect(runs.disabled.stdout).toContain('--expect-signer local');
    expect(runs.disabled.code).toBe(2);
  });

  it('7c. a package installed on a deployment with no project config: its ledger is checked, exit 0, then 1', () => {
    expect(doc(runs.bare)).toMatchObject({
      signer: 'local', installedPackages: { read: [{ id: 'com.example.os44794.pkg', version: '1.0.0' }], notRead: [] }, report: { ok: true, unchecked: [], rows: [] },
    });
    expect(doc(runs.bare).report.objects).toContain(LEDGER);
    expect(runs.bare.code).toBe(0);
    expect(doc(runs.bareTampered).report.rows.map((r: any) => [r.object, r.row, r.verdict])).toEqual([[LEDGER, 'p1', 'modified'], [LEDGER, 'p2', 'missing']]);
    expect(runs.bareTampered.code).toBe(1);
  });

  it('7d. a host with no signer and the platform\'s own plugins: a verdict from the local key, exit 0', () => {
    expect(doc(runs.standard)).toMatchObject({ signer: 'local', notComposed: [], report: { ok: true, unchecked: [], rows: [] } });
    expect(doc(runs.standard).report.objects).toContain(LEDGER);
    expect(runs.standard.code).toBe(0);
  });

  it('7e. a plugin of the host that hooks a phase this run does not reach: the signer is not known, exit 2', () => {
    expect(doc(runs.lateHook)).toMatchObject({
      error: 'signer_unknown', notComposed: [], mayRegisterSigner: [expect.stringMatching(/'com\.example\.os44794\.ledger'.*'kernel:bootstrapped'/)],
      message: expect.stringContaining('--expect-signer local'),
    });
    expect(runs.lateHook.code).toBe(2);
  });

  it('8. a stored checkpoint that names no object is counted and nothing else fails: not a pass, exit 2', () => {
    expect(runs.unnamedHuman.stdout).toContain('NOT checked: 1 stored checkpoint(s) that name no object');
    expect(runs.unnamedHuman.stdout).not.toContain('The sealed ledger verifies');
    expect(runs.unnamedHuman.code).toBe(2);
  });
});

describe('os audit verify --expect-signer: the operator states who signs (#44794)', () => {
  const OTHER = 'com.example.os44794.other';
  const statedRuns = {} as Record<
    'disable' | 'besideDisabled' | 'besideDisabledTampered' | 'lateHook' | 'lateHookTampered' | 'noneRegistered' | 'confirmed' | 'contradicted',
    Run
  >;
  const verdicts = (r: Run) => doc(r).report.rows.map((row: any) => [row.object, row.row, row.verdict]);

  beforeAll(async () => {
    const { host, db, tampered, pins } = stated;
    const over = (file: string, expected: string) => ['--database-url', `file:${file}`, '--expect-signer', expected, '--json'];

    // The host, its ledger's plugin in the config, beside an installed plugin that has nothing to do with it and is disabled.
    const home = { OS_HOME: join(host, 'home-beside-disabled') };
    const bystander = artifact(host, OTHER, `export default { name: '${OTHER}', version: '1.0.0', type: 'standard', async init() {}, async start() {} };\n`);
    const install = await cli(host, ['plugin', 'install', bystander, '--trust-unsigned', '--json'], home);
    if (install.code !== 0) throw new Error(`the bystander was not installed\n${install.stdout}${install.stderr}`);
    statedRuns.disable = await cli(host, ['plugin', 'disable', OTHER, '--json'], home);
    statedRuns.besideDisabled = await run(host, over(db, 'local'), home);
    statedRuns.besideDisabledTampered = await run(host, over(tampered, 'local'), home);

    const lateHook = { FIXTURE_LATE_HOOK: '1' };
    statedRuns.lateHook = await run(host, over(db, 'local'), lateHook);
    statedRuns.lateHookTampered = await run(host, over(tampered, 'local'), lateHook);

    // On a host where no plugin leaves the signer open: without the flag it gets a verdict (case 1).
    statedRuns.noneRegistered = await run(host, over(db, 'registered'));
    statedRuns.confirmed = await run(host, over(db, 'registered'), { FIXTURE_SIGNER_PINS: pins });
    statedRuns.contradicted = await run(host, over(db, 'local'), { FIXTURE_SIGNER_PINS: pins });
  }, HOOK_TIMEOUT_MS);

  it('9. local, beside a disabled installed plugin: a verdict from the local key, which the plugin does not stop, exit 0, then 1', () => {
    expect(statedRuns.disable.code, statedRuns.disable.stdout + statedRuns.disable.stderr).toBe(0);
    expect(doc(statedRuns.besideDisabled)).toMatchObject({
      signer: 'local', signerNote: null, notComposed: [expect.stringContaining(`${OTHER}@1.0.0 is disabled`)],
      report: { ok: true, unchecked: [], faults: [], rows: [] },
    });
    expect(doc(statedRuns.besideDisabled).report.objects).toContain(LEDGER);
    expect(statedRuns.besideDisabled.code).toBe(0);
    expect(verdicts(statedRuns.besideDisabledTampered)).toEqual([[LEDGER, 'p1', 'modified'], [LEDGER, 'p2', 'missing']]);
    expect(statedRuns.besideDisabledTampered.code).toBe(1);
  });

  it('9b. local, with a plugin of the host that hooks a phase this run does not reach: exit 0, then 1', () => {
    expect(doc(statedRuns.lateHook)).toMatchObject({ signer: 'local', signerNote: null, report: { ok: true, unchecked: [], faults: [], rows: [] } });
    expect(doc(statedRuns.lateHook).report.objects).toContain(LEDGER);
    expect(statedRuns.lateHook.code).toBe(0);
    expect(verdicts(statedRuns.lateHookTampered)).toEqual([[LEDGER, 'p1', 'modified'], [LEDGER, 'p2', 'missing']]);
    expect(statedRuns.lateHookTampered.code).toBe(1);
  });

  it('9c. registered, and this run holds none: the signer is not known, never the local key, exit 2', () => {
    expect(doc(statedRuns.noneRegistered)).toMatchObject({ error: 'signer_unknown', mayRegisterSigner: [], message: expect.stringContaining('none is registered in this run') });
    expect(doc(statedRuns.noneRegistered)).not.toHaveProperty('report');
    expect(statedRuns.noneRegistered.code).toBe(2);
  });

  it('9d. a signer registered: registered is confirmed, exit 0; local is contradicted, no verdict, exit 2', () => {
    expect(doc(statedRuns.confirmed)).toMatchObject({ signer: 'registered', signerNote: null, report: { ok: true, faults: [], rows: [] } });
    expect(statedRuns.confirmed.code).toBe(0);
    expect(doc(statedRuns.contradicted)).toMatchObject({ error: 'signer_registered', message: expect.stringContaining('--expect-signer local') });
    expect(doc(statedRuns.contradicted)).not.toHaveProperty('report');
    expect(statedRuns.contradicted.code).toBe(2);
  });
});
