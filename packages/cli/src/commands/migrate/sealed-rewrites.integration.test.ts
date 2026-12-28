// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 180 — spawns the real producer once per single-cause fixture: three sealing children, one real plugin install, then the built CLI: each of the four ledger rewrites dry and applied under a host signer, the same signer broken, left out and installed instead of configured, and blank-single-values and blank-multi-values dry, refused and applied over a sealed object, each followed by os audit verify; slowest CI reading 139.10 s (push run 52244990015) x 1.25, rounded up; the 120 before named no CI reading

/**
 * The `os migrate` commands that rewrite sealed rows, on a host whose plugin
 * registers the checkpoint signer and sink (#45207, #45206).
 *
 * The real commands, spawned from the shipped entry in a project whose
 * `objectstack.config.ts` lists the plugin and whose artifact declares a sealed
 * object of the app. A child seals the rows with plugin-audit's own sealer,
 * under the plugin's signer. Pinned:
 *
 *   1. the four `audit-*` commands load that plugin: the dry run says who
 *      signs, `--apply` stores each amendment under the host's key and hands it
 *      to the host's sink, and `os audit verify` then reads each row `redacted`.
 *      Red before: every sealed row was refused, exit 1;
 *   2. the same with the plugin installed by `os plugin install`;
 *   3. a signer that cannot be resolved ends the run, exit 1; a plugin that
 *      cannot be loaded is named, and the rows its signer sealed are refused;
 *   4. no `audit-*` run creates a table of a host plugin. The `--apply` of
 *      `blank-*-values` does: its own boot composes the deployment, the host
 *      plugins with it, and creates that set's missing tables before it
 *      writes, as `os migrate apply` does (#45748);
 *   5. `blank-single-values` and `blank-multi-values` amend a sealed row too,
 *      and refuse one whose blank stands in a column sealed in clear: counted,
 *      named, exit 1. Red before: the row was rewritten with no amendment, and
 *      `os audit verify` read it `modified`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { MANIFEST_FILENAME, computeIntegrity, createTarGz, type ArchiveFile } from '../../utils/osplugin.js';

// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/runtime';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
/** The shipped entry: the commands compiled in `dist/`. */
const CLI = join(CLI_ROOT, 'bin', 'run.js');
const BUILT_COMMAND = join(CLI_ROOT, 'dist', 'commands', 'migrate', 'blank-single-values.js');

const HOOK_TIMEOUT_MS = 420_000;
const RUN_BUDGET_MS = 120_000;
const PLUGIN_ID = 'com.example.sealhost';
const LEDGER = 'sealapp_ledger';
const HOST_TABLE = 'sealhost_state';
const AUDIT_COMMANDS = ['audit-key-material', 'audit-side-copies', 'audit-mail-bodies', 'audit-metadata-bodies'] as const;

const OVERRIDING_ENV = ['OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'] as const;

function childEnv(overrides: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'TEST' || key === 'VITEST' || key.startsWith('VITEST_') || key === 'NODE_PATH') continue;
    env[key] = value;
  }
  for (const key of OVERRIDING_ENV) env[key] = undefined;
  return { ...env, OS_SECRET_KEY: '4520'.repeat(16), OS_TELEMETRY_DB: '0', NO_COLOR: '1', NODE_ENV: undefined, ...overrides };
}

/** The host plugin: a table of its own, the signer (one key of a fixed seed), and a sink that keeps what it is handed. */
const PLUGIN = `
import { appendFileSync } from 'node:fs';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 7)]), format: 'der', type: 'pkcs8' });
const raw = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
const keyId = createHash('sha256').update(raw).digest('hex');
const signer = {
  sign: async (bytes) => ({ keyId, signature: sign(null, bytes, key).toString('base64') }),
  trustedPublicKey: async (id) => (id === keyId ? raw.toString('base64') : null),
};
export const hostPlugin = (needs = []) => ({
  name: '${PLUGIN_ID}',
  version: '1.0.0',
  type: 'standard',
  dependencies: ['com.objectstack.engine.objectql', ...needs],
  async init(ctx) {
    ctx.getService('manifest').register({
      id: '${PLUGIN_ID}', name: 'Seal host', version: '1.0.0', type: 'plugin', scope: 'system',
      objects: [{ name: '${HOST_TABLE}', label: 'State', systemFields: false, fields: { id: { type: 'text' }, value: { type: 'text' } } }],
    });
    if (process.env.FIXTURE_BROKEN_SIGNER) {
      ctx.registerServiceFactory('audit.checkpointSigner', () => { throw new Error('KMS client cannot start'); });
    } else {
      ctx.registerService('audit.checkpointSigner', signer);
    }
    if (process.env.FIXTURE_SINK) {
      ctx.registerService('audit.checkpointSink', {
        deliver: async (entry) => { appendFileSync(process.env.FIXTURE_SINK, JSON.stringify({ kind: entry.kind, by: entry.body.rewritten_by }) + '\\n'); },
      });
    }
  },
  async start() {},
});
`;

const APP = {
  manifest: { id: 'com.example.sealapp', name: 'sealapp', version: '1.0.0', type: 'app', namespace: 'sealapp' },
  objects: [{
    name: LEDGER,
    label: 'App ledger',
    systemFields: false,
    fields: {
      id: { type: 'text' },
      created_at: { type: 'datetime' },
      tenant_id: { type: 'text' },
      channel: { type: 'select', options: [{ value: 'mail', label: 'Mail' }, { value: 'phone', label: 'Phone' }] },
      topics: { type: 'multiselect', options: [{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }] },
      region: { type: 'select', options: [{ value: 'north', label: 'North' }] },
    },
    lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields: ['channel', 'topics'] } },
  }, {
    name: 'sealapp_note',
    label: 'Note',
    fields: { title: { type: 'text' }, kind: { type: 'select', options: [{ value: 'a', label: 'A' }] } },
  }],
};

/** Seals one checkpoint per object: a copy per ledger rewrite, and the app's rows. */
const SEAL_CHILD = `
const { hostPlugin } = await import(process.env.FIXTURE_PLUGIN);
const rt = await import('@objectstack/runtime');
const { PlatformObjectsPlugin } = await import('@objectstack/platform-objects/plugin');
const { AuditPlugin } = await import('@objectstack/plugin-audit');
const { LocalCryptoProvider } = await import('@objectstack/service-settings');
const stack = await rt.createStandaloneStack({ projectRoot: process.env.FIXTURE_PROJECT, databaseUrl: 'file:' + process.env.FIXTURE_DB, skipSeedData: true });
const runtime = new rt.Runtime({ cluster: false });
const kernel = runtime.getKernel();
for (const plugin of stack.plugins) await kernel.use(plugin);
await kernel.use(new PlatformObjectsPlugin());
await kernel.use(hostPlugin());
const audit = new AuditPlugin({ cryptoProvider: new LocalCryptoProvider({ mode: 'production', env: { ...process.env, OS_CRYPTO_AUTOKEY: undefined } }) });
await kernel.use(audit);
await runtime.start();
await audit.sealer.stop(); // the pass runs here, not on the loop's clock
const H = 3600000;
const settled = Math.floor(Date.now() / H) * H - 3 * H;
const at = (minute) => new Date(settled + minute * 60000).toISOString();
const engine = kernel.getService('objectql');
const store = (object) => engine.getDriverForObject(object);
const copy = (id, minute, object_name, snapshot) => ({ id, created_at: at(minute), action: 'create', object_name, record_id: id + '_rec', tenant_id: 'org_a', new_value: JSON.stringify(snapshot) });
for (const row of [
  copy('key', 1, 'sys_secret', { id: 'sec_1', namespace: 'n', ciphertext: 'secret-text' }),
  copy('side', 2, 'sys_approval_request', { id: 'ar_1', status: 'kept', payload_json: 'secret-text' }),
  copy('mail', 3, 'sys_email', { id: 'em_1', subject: 'kept', body_text: 'secret-text' }),
  copy('meta', 4, 'sys_metadata', { id: 'md_1', name: 'kept', checksum: 'sha256:' + 'a'.repeat(64) }),
]) await store('sys_audit_log').create('sys_audit_log', row);
await store('sys_activity').create('sys_activity', {
  id: 'act', organization_id: 'org_a', timestamp: new Date().toISOString(), type: 'created', summary: 'Created', object_name: 'sys_secret', record_id: 'sec_1',
  metadata: JSON.stringify({ old: null, new: { id: 'sec_1', ciphertext: 'secret-text' } }),
});
await store('${LEDGER}').knex('${LEDGER}').insert([
  { id: 'b1', created_at: at(1), tenant_id: 'org_a', channel: '', topics: '["one"]', region: 'north' },
  { id: 'b2', created_at: at(2), tenant_id: 'org_a', channel: 'mail', topics: '[]', region: 'north' },
  { id: 'b3', created_at: at(3), tenant_id: 'org_a', channel: 'phone', topics: '["two"]', region: process.env.FIXTURE_CLEAR ? '' : 'north' },
]);
await store('sealapp_note').knex('sealapp_note').insert([{ id: 'n1', organization_id: 'org_a', title: 'one', kind: '' }]);
const checkpoints = await audit.sealer.runPass();
await store('${LEDGER}').knex('${LEDGER}').insert([{ id: 'late', created_at: new Date().toISOString(), tenant_id: 'org_a', channel: '', topics: '["one"]', region: 'north' }]);
await store('sys_audit_log').knex.raw('DROP TABLE IF EXISTS ${HOST_TABLE}');
await kernel.shutdown();
process.stderr.write('[fixture] sealed ' + JSON.stringify({ checkpoints }) + '\\n');
process.exit(0);
`;

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function cli(cwd: string, args: string[], env: Record<string, string | undefined> = {}): Promise<Run> {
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
function project(config: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-sealed-rewrites-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'host-plugin.mjs'), PLUGIN);
  writeFileSync(join(dir, 'objectstack.config.ts'), config);
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist', 'objectstack.json'), JSON.stringify(APP));
  return dir;
}
const HOST_CONFIG = (plugins: string) => `import { hostPlugin } from './host-plugin.mjs';\nexport default { ...${JSON.stringify(APP)}, plugins: [${plugins}] };\n`;

function seal(dir: string, db: string, env: Record<string, string> = {}): string {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', SEAL_CHILD], {
    cwd: CLI_ROOT,
    env: childEnv({
      OS_ARTIFACT_PATH: join(dir, 'dist', 'objectstack.json'),
      FIXTURE_PROJECT: dir,
      FIXTURE_PLUGIN: join(dir, 'host-plugin.mjs'),
      FIXTURE_DB: db,
      ...env,
    }),
    encoding: 'utf8',
    timeout: RUN_BUDGET_MS,
  });
  return String(child.stderr).split('\n').find((l) => l.startsWith('[fixture] sealed ')) ?? String(child.stderr).slice(-3000);
}

function query(db: string, sql: string): any[] {
  const store = new Database(db, { readonly: true });
  try {
    return store.prepare(sql).all();
  } finally {
    store.close();
  }
}

/** The plugin as an unsigned `.osplugin`. */
function artifact(dir: string): string {
  const text = (t: string) => new TextEncoder().encode(t);
  const files: ArchiveFile[] = [{ path: 'dist/index.mjs', data: text(`${PLUGIN}\nexport default hostPlugin();\n`) }];
  const manifest = { id: PLUGIN_ID, version: '1.0.0', name: 'Seal host', type: 'plugin', runtime: 'node', packaging: 'bundled', integrity: computeIntegrity(files) };
  const path = join(dir, `${PLUGIN_ID}.osplugin`);
  writeFileSync(path, createTarGz([...files, { path: MANIFEST_FILENAME, data: text(JSON.stringify(manifest)) }]));
  return path;
}

const migrate = (dir: string, db: string, command: string, args: string[] = [], env: Record<string, string | undefined> = {}): Promise<Run> =>
  cli(dir, ['migrate', command, '--database-url', `file:${db}`, ...args], env);
const verify = (dir: string, db: string, env: Record<string, string | undefined> = {}): Promise<Run> =>
  cli(dir, ['audit', 'verify', '--database-url', `file:${db}`, '--json'], env);
const APPLY = ['--apply', '--yes', '--sealer-stopped', '--json'];
/** The hot run's counts on the sealed ledger. */
const onLedger = (r: Run) => doc(r).report.byObject.sys_audit_log;
const verdicts = (r: Run) => doc(r).report.rows.map((row: any) => [row.object, row.row, row.verdict]);
const hostTable = (db: string) => query(db, `SELECT name FROM sqlite_master WHERE name = '${HOST_TABLE}'`);

let host: string;
let base: string;

beforeAll(() => {
  if (!existsSync(BUILT_COMMAND)) {
    throw new Error(`packages/cli is not built: ${BUILT_COMMAND} does not exist. Run: pnpm exec turbo run build --filter=@objectstack/cli`);
  }
  host = project(HOST_CONFIG('hostPlugin()'));
  base = join(host, 'base.db');
  expect(seal(host, base)).toBe('[fixture] sealed {"checkpoints":2}');
  expect(hostTable(base)).toEqual([]);
}, HOOK_TIMEOUT_MS);

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A copy of the sealed database, for one group of runs. */
function fresh(dir: string, name: string, from = base): string {
  const db = join(dir, `${name}.db`);
  copyFileSync(from, db);
  return db;
}

describe('os migrate audit-* under a checkpoint signer the host registers (#45207)', () => {
  const dry = {} as Record<string, Run>;
  const applied = {} as Record<string, Run>;
  let db: string;
  let sink: string;
  let checked: Run;
  let human: Run;
  let broken: Run;
  let leftOut: Run;
  let installed: Run;
  let installedDb: string;

  beforeAll(async () => {
    db = fresh(host, 'audit');
    sink = join(host, 'sink.jsonl');
    for (const command of AUDIT_COMMANDS) dry[command] = await migrate(host, db, command, ['--json']);
    human = await migrate(host, db, 'audit-key-material');
    broken = await migrate(host, db, 'audit-key-material', APPLY, { FIXTURE_BROKEN_SIGNER: '1' });
    const without = project(HOST_CONFIG("hostPlugin(['com.example.absent'])"));
    leftOut = await migrate(without, db, 'audit-key-material', ['--json']);
    for (const command of AUDIT_COMMANDS) applied[command] = await migrate(host, db, command, APPLY, { FIXTURE_SINK: sink });
    checked = await verify(host, db);

    // The same plugin, installed with `os plugin install` and in no config.
    const dir = project(HOST_CONFIG(''));
    installedDb = fresh(dir, 'installed');
    const home = { OS_HOME: join(dir, 'home') };
    const install = await cli(dir, ['plugin', 'install', artifact(dir), '--trust-unsigned', '--json'], home);
    if (install.code !== 0) throw new Error(`the plugin was not installed\n${install.stdout}${install.stderr}`);
    installed = await migrate(dir, installedDb, 'audit-key-material', APPLY, home);
  }, HOOK_TIMEOUT_MS);

  it.each(AUDIT_COMMANDS)('%s: the dry run decides the sealed row as --apply does, and says who signs, exit 0', (command) => {
    expect(doc(dry[command])).toMatchObject({ apply: false, signing: { signer: 'registered', sink: null, notComposed: [], mayRegisterSigner: [] } });
    expect(onLedger(dry[command])).toMatchObject({ rewritten: 1, refused: 0 });
    expect(dry[command].code).toBe(0);
  });

  it('in text too', () => {
    expect(human.stdout).toContain('Signer: the checkpoint signer this host registers (audit.checkpointSigner)');
    expect(human.code).toBe(0);
  });

  it.each(AUDIT_COMMANDS)('%s --apply: rewrites the sealed row under a signed amendment, which the host sink takes, exit 0', (command) => {
    expect(doc(applied[command])).toMatchObject({ apply: true, signing: { signer: 'registered', sink: 'registered' } });
    expect(onLedger(applied[command]), applied[command].stderr).toMatchObject({ rewritten: 1, refused: 0 });
    expect(applied[command].code).toBe(0);
    expect(readFileSync(sink, 'utf8').split('\n')).toContain(JSON.stringify({ kind: 'amendment', by: `os migrate ${command}` }));
  });

  it('and os audit verify reads each of the four rows redacted, under the host signer, exit 0', () => {
    expect(verdicts(checked).sort()).toEqual(['key', 'mail', 'meta', 'side'].map((id) => ['sys_audit_log', id, 'redacted']));
    expect(doc(checked)).toMatchObject({ signer: 'registered', report: { ok: true, faults: [] } });
    expect(checked.code).toBe(0);
  });

  it('the copy in sys_activity, a rotation-managed table, is rewritten too', () => {
    expect(doc(applied['audit-key-material']).report.byObject.sys_activity).toMatchObject({ rewritten: 1 });
    expect(query(db, "SELECT metadata FROM sys_activity WHERE id = 'act'")[0].metadata).not.toContain('secret-text');
  });

  it('no run created the table of the host plugin', () => {
    expect(hostTable(db)).toEqual([]);
    expect(hostTable(installedDb)).toEqual([]);
  });

  it('a registered signer that cannot be resolved ends the run, exit 1', () => {
    expect(doc(broken).error).toContain("the 'audit.checkpointSigner' service is registered but could not be resolved (KMS client cannot start)");
    expect(broken.code).toBe(1);
  });

  it('a plugin that cannot be loaded is named, and the row its signer sealed is refused, exit 1', () => {
    expect(doc(leftOut).signing).toMatchObject({ signer: 'local', notComposed: [expect.stringContaining(`'${PLUGIN_ID}'`)] });
    expect(onLedger(leftOut)).toMatchObject({ rewritten: 0, refused: 1 });
    expect(leftOut.code).toBe(1);
  });

  it('the plugin installed with os plugin install signs as one of the config does, exit 0', () => {
    expect(doc(installed)).toMatchObject({ signing: { signer: 'registered', notComposed: [] } });
    expect(onLedger(installed), installed.stderr).toMatchObject({ rewritten: 1, refused: 0 });
    expect(installed.code).toBe(0);
  });
});

describe('os migrate blank-*-values on a sealed object of the app (#45206)', () => {
  const runs = {} as Record<
    'dry' | 'unlocked' | 'single' | 'multi' | 'again' | 'verified' | 'clearDry' | 'clear' | 'clearVerified',
    Run
  >;
  let db: string;
  let clearDb: string;
  const channelOf = (file: string, id: string) => query(file, `SELECT channel FROM ${LEDGER} WHERE id = '${id}'`)[0].channel;

  beforeAll(async () => {
    db = fresh(host, 'blank');
    runs.dry = await migrate(host, db, 'blank-single-values', ['--json']);
    runs.unlocked = await migrate(host, db, 'blank-single-values', ['--apply', '--yes', '--json']);
    runs.single = await migrate(host, db, 'blank-single-values', APPLY);
    runs.multi = await migrate(host, db, 'blank-multi-values', APPLY);
    runs.again = await migrate(host, db, 'blank-single-values', ['--apply', '--yes', '--json']);
    runs.verified = await verify(host, db);

    clearDb = join(host, 'clear.db');
    expect(seal(host, clearDb, { FIXTURE_CLEAR: '1' })).toBe('[fixture] sealed {"checkpoints":2}');
    runs.clearDry = await migrate(host, clearDb, 'blank-single-values');
    runs.clear = await migrate(host, clearDb, 'blank-single-values', APPLY);
    runs.clearVerified = await verify(host, clearDb);
  }, HOOK_TIMEOUT_MS);

  it('the dry run says that the sealed row would be amended and who signs, and changes nothing, exit 0', () => {
    expect(doc(runs.dry).report).toMatchObject({ blankValues: 3, cleared: 0, sealed: { amended: 1, refused: [], signing: { signer: 'registered' } } });
    expect(runs.dry.code).toBe(0);
  });

  it('--apply without --sealer-stopped is refused on SQLite before any row is rewritten, exit 1', () => {
    expect(doc(runs.unlocked).error).toContain('--sealer-stopped');
    expect(runs.unlocked.code).toBe(1);
  });

  it('--apply rewrites the sealed row under an amendment, and every other row as before, exit 0', () => {
    expect(doc(runs.single).report, runs.single.stderr).toMatchObject({ blankValues: 3, cleared: 3, failures: [], sealed: { amended: 1, refused: [] } });
    expect(runs.single.code).toBe(0);
    expect(channelOf(db, 'b1')).toBeNull();
    expect(channelOf(db, 'late')).toBeNull();
    expect(query(db, "SELECT kind FROM sealapp_note WHERE id = 'n1'")[0].kind).toBeNull();
    expect(doc(runs.multi).report).toMatchObject({ blankValues: 1, cleared: 1, sealed: { amended: 1, refused: [] } });
    expect(runs.multi.code).toBe(0);
  });

  it('os audit verify then reads both rows redacted, exit 0', () => {
    expect(verdicts(runs.verified)).toEqual([[LEDGER, 'b1', 'redacted'], [LEDGER, 'b2', 'redacted']]);
    expect(runs.verified.code).toBe(0);
  });

  it('a second run finds nothing, and needs no --sealer-stopped, exit 0', () => {
    expect(doc(runs.again).report.blankValues).toBe(0);
    expect(runs.again.code).toBe(0);
    // The `--apply` boot's held-back schema work, run before its first write, creates the
    // composed set's missing tables, the host plugin's among them, as `os migrate apply` does.
    expect(hostTable(db)).toEqual([{ name: HOST_TABLE }]);
  });

  it('a blank in a column sealed in clear: the row is refused, counted and named, exit 1, and verifies as it stood', () => {
    expect(runs.clearDry.stdout).toContain(`Sealed row ${LEDGER} b3 (region) would not be rewritten`);
    expect(runs.clearDry.code).toBe(1);
    expect(doc(runs.clear).report).toMatchObject({
      blankValues: 4, cleared: 3,
      sealed: { amended: 1, refused: [{ object: LEDGER, recordId: 'b3', fields: ['region'], error: expect.stringContaining("column 'region' is sealed in clear") }] },
    });
    expect(runs.clear.code).toBe(1);
    expect(query(clearDb, `SELECT region FROM ${LEDGER} WHERE id = 'b3'`)[0].region).toBe('');
    expect(verdicts(runs.clearVerified)).toEqual([[LEDGER, 'b1', 'redacted']]);
    expect(runs.clearVerified.code).toBe(0);
  });
});
