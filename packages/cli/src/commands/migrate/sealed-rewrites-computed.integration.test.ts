// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 170 — spawns the real producer once per single-cause fixture: two sealing passes in one child, then the built CLI: nine row-rewriting commands, each dry and applied over a sealed object, their refusals, and one os audit verify; slowest CI reading 134.68 s (push run 52238869522) x 1.25, rounded up; the 120 before named no CI reading

/**
 * The nine `os migrate` commands that rewrite rows through the engine, over
 * sealed objects of the app (`lifecycle.seal`, ADR-0154 D7).
 *
 * A child seals the rows with plugin-audit's own sealer; then the app's current
 * metadata is put in place, in which some fields are newer than the seal, and
 * the real commands run over it. In each case the write changes a second sealed
 * column besides the one the command is about (a rate, a factor, a stored
 * expression), except for the file field. Pinned:
 *
 *   1. the dry run says how many rows would be amended, and changes nothing;
 *   2. `--apply` amends each row, then rewrites it, and `os audit verify` reads
 *      it `redacted`. Red before: exit 0 with no amendment, then `modified`;
 *   3. a row whose amendment cannot be written is refused, counted and named,
 *      exit 1; the rows of an object without a seal are rewritten as before;
 *   4. a refused file value keeps the file flag from being recorded, and none
 *      of its bytes are uploaded;
 *   5. a row a validation rule refuses is found by `--apply` only: it stays,
 *      exit 1, with its amendment stored, and a second run stores no second one.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/runtime';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** The shipped entry: the commands compiled in `dist/`. */
const CLI = join(CLI_ROOT, 'bin', 'run.js');
const BUILT_COMMAND = join(CLI_ROOT, 'dist', 'commands', 'migrate', 'stored-expressions.js');
const HOOK_TIMEOUT_MS = 420_000;
const RUN_BUDGET_MS = 120_000;
const APPLY = ['--apply', '--yes', '--sealer-stopped'];

const text = (o = {}) => ({ type: 'text', ...o });
const number = (o = {}) => ({ type: 'number', ...o });
const computed = (source: string) => number({ expression: { dialect: 'cel', source } });
const level = { type: 'select', options: [{ value: 'true', label: 'Yes' }, { value: 'no', label: 'No' }] };
const code = text({ valueDomain: 'iso_4217_currency' });
const amount = (o = {}) => ({ type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', ...o } });
const sealed = (name: string, valueFields: string[], fields: Record<string, unknown>) => ({
  name,
  label: name,
  fields: { id: text(), created_at: { type: 'datetime' }, ...fields },
  lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields, chainField: 'organization_id' } },
});

/** The app as it is now, or as it was when its rows were sealed: before the fields `now` adds or retypes. */
function app(now: boolean) {
  const later = (fields: Record<string, unknown>, was: Record<string, unknown> = {}) => (now ? fields : was);
  return {
    manifest: { id: 'com.example.rw', name: 'rw', version: '1.0.0', type: 'app', namespace: 'rw' },
    objects: [
      sealed('rw_expr', ['twice', 'thrice'], { qty: number(), twice: computed('record.qty * 2'), thrice: computed('record.qty * 3') }),
      sealed('rw_opt', ['level', 'score'], { level, score: computed('record.level == "true" ? 1 : 0') }),
      sealed('rw_unit', ['uom', 'score'], { uom: text({ unitConfig: { unitMode: 'code' } }), score: computed('record.uom == "KGM" ? 1 : 0') }),
      sealed('rw_cur', ['currency_code', 'score'], { currency_code: code, amount: amount(), score: computed('record.currency_code == "USD" ? 1 : 0') }),
      sealed('rw_home', ['amount_home', 'amount_rate'], {
        currency_code: code,
        invoice_date: { type: 'date' },
        amount: amount({ homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' } }),
        amount_home: { type: 'currency', readonly: true },
        amount_rate: number({ readonly: true }),
      }),
      sealed('rw_base', ['base_quantity', 'base_factor'], {
        quantity: number({ scale: 5, unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' } } }),
        unit_code: text(),
        units_per_pack: number({ scale: 5 }),
        base_quantity: number({ scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } }),
        base_factor: number({ scale: 12, readonly: true }),
      }),
      sealed('rw_sum', ['busy'], {
        busy: now ? computed('record.item_count == 1 ? 1 : 0') : number(),
        ...later({ item_count: { type: 'summary', summaryOperations: { object: 'rw_item', field: 'id', function: 'count' } } }),
      }),
      { name: 'rw_item', label: 'Item', fields: { parent: { type: 'master_detail', reference: 'rw_sum' } } },
      sealed('rw_txt', ['score'], { score: now ? computed('record.body == "42" ? 1 : 0') : number(), ...later({ body: text() }) }),
      sealed('rw_file', ['title'], { title: text(), ...later({ doc: { type: 'file' } }) }),
      sealed('rw_clear', ['note'], { note: text(), level }),
      sealed('rw_was', ['note'], { note: text(), ...later({ body: text(), doc: { type: 'file' } }, { body: number(), doc: text() }) }),
      {
        ...sealed('rw_rule', ['twice'], { qty: number(), twice: computed('record.qty * 2') }),
        validations: [{ type: 'script', name: 'qty_not_three', condition: 'record.qty == 3', message: 'Three is not a quantity here.' }],
      },
      // Only a roll-up that is undefined on an empty set: `summary-nulls` has nothing to do here but name it.
      { name: 'rw_max', label: 'Max', fields: { top: { type: 'summary', summaryOperations: { object: 'rw_max_item', field: 'n', function: 'max' } } } },
      { name: 'rw_max_item', label: 'Max item', fields: { n: number(), parent: { type: 'master_detail', reference: 'rw_max' } } },
      { name: 'rw_open', label: 'Unsealed', fields: { level } },
    ],
  };
}

const SEAL_CHILD = `
const rt = await import('@objectstack/runtime');
const { PlatformObjectsPlugin } = await import('@objectstack/platform-objects/plugin');
const { AuditPlugin } = await import('@objectstack/plugin-audit');
const { LocalCryptoProvider, SettingsServicePlugin } = await import('@objectstack/service-settings');
const { StorageServicePlugin } = await import('@objectstack/service-storage');
const stack = await rt.createStandaloneStack({ projectRoot: process.env.FIXTURE_PROJECT, databaseUrl: 'file:' + process.env.FIXTURE_DB, skipSeedData: true });
const runtime = new rt.Runtime({ cluster: false });
const kernel = runtime.getKernel();
const crypto = () => new LocalCryptoProvider({ mode: 'production', env: { ...process.env, OS_CRYPTO_AUTOKEY: undefined } });
for (const plugin of stack.plugins) await kernel.use(plugin);
await kernel.use(new PlatformObjectsPlugin());
await kernel.use(new SettingsServicePlugin({ cryptoProvider: crypto() }));
await kernel.use(new StorageServicePlugin({ registerRoutes: false }));
const audit = new AuditPlugin({ cryptoProvider: crypto() });
await kernel.use(audit);
await runtime.start();
await audit.sealer.stop(); // the pass runs here, not on the loop's clock
const engine = kernel.getService('objectql');
const knexOf = (object) => engine.getDriverForObject(object).knex;
const H = 3600000;
const at = new Date(Math.floor(Date.now() / H) * H - 3 * H + 60000).toISOString();
const put = (object, row) => knexOf(object)(object).insert({ id: 'r1', organization_id: 'org_a', created_at: at, updated_at: at, ...row });
await put('rw_expr', { qty: 3 });
await put('rw_rule', { qty: 3 });
await put('rw_opt', { level: '1.0', score: 0 });
await put('rw_unit', { uom: 'kg', score: 0 });
await put('rw_cur', { amount: 5, score: 0 });
await put('rw_home', { amount: 5, currency_code: 'USD', invoice_date: '2026-02-01' });
await put('rw_base', { quantity: 1500, unit_code: 'GRM' });
await put('rw_sum', { busy: 0 });
await put('rw_item', { parent: 'r1' });
await put('rw_txt', { score: 0 });
await put('rw_file', { title: 'kept' });
await put('rw_clear', { note: 'kept', level: '1.0' });
await put('rw_was', { note: 'kept', body: 42, doc: JSON.stringify({ url: 'data:text/plain;base64,aGk=', name: 'b.txt' }) });
await put('rw_open', { level: '1.0' });
await put('sys_file', { id: 'f1', key: 'user/f1/a.txt', name: 'a.txt', mime_type: 'text/plain', size: 1, scope: 'user', status: 'committed' });
const checkpoints = await audit.sealer.runPass();
// What the fields added since hold: values an earlier release stored.
await knexOf('rw_txt').raw('ALTER TABLE rw_txt ADD COLUMN body');
await knexOf('rw_txt')('rw_txt').update({ body: 42 });
await knexOf('rw_file').raw('ALTER TABLE rw_file ADD COLUMN doc TEXT');
await knexOf('rw_file')('rw_file').update({ doc: JSON.stringify({ url: '/api/v1/storage/files/f1', name: 'a.txt' }) });
await kernel.shutdown();
process.stderr.write('[fixture] sealed ' + JSON.stringify({ checkpoints }) + '\\n');
process.exit(0);
`;

let dir: string;
let base: string;
let db: string;
let raced: string;
let ruled: string;

function childEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(TEST|VITEST.*|NODE_PATH|NODE_ENV|OS_.*|DATABASE_URL|TURSO_DATABASE_URL)$/.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    OS_SECRET_KEY: '4576'.repeat(16),
    OS_TELEMETRY_DB: '0',
    OS_LOCALIZATION_CURRENCY: 'USD',
    OS_HOME: join(dir, 'home'),
    OS_STORAGE_ROOT: join(dir, 'files'),
    OS_ARTIFACT_PATH: join(dir, 'dist', 'objectstack.json'),
    NO_COLOR: '1',
    ...overrides,
  };
}

interface Run { code: number | null; stdout: string; stderr: string }

function cli(...args: string[]): Promise<Run> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: dir, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += String(c); });
    child.stderr.on('data', (c) => { stderr += String(c); });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`os ${args.join(' ')} did not finish within ${RUN_BUDGET_MS}ms`));
    }, RUN_BUDGET_MS);
    child.on('error', (err) => { clearTimeout(timer); fail(err); });
    child.on('close', (code) => { clearTimeout(timer); done({ code, stdout, stderr }); });
  });
}

const migrate = (file: string, command: string, ...args: string[]): Promise<Run> =>
  cli('migrate', command, '--database-url', `file:${file}`, ...args);

const doc = (r: Run): any => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`no JSON document (exit ${r.code})\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(-2000)}`);
  }
};
const sealedOf = (r: Run): any => doc(r).sealed ?? doc(r).report?.sealed;

function rowOf(file: string, object: string): any {
  const store = new Database(file, { readonly: true });
  try {
    return store.prepare(`SELECT * FROM ${object}`).get();
  } finally {
    store.close();
  }
}

/** The stored amendments of an object's rows. */
function amendmentsOf(file: string, object: string): any[] {
  const store = new Database(file, { readonly: true });
  try {
    return store.prepare('SELECT * FROM sys_audit_amendment WHERE sealed_object = ?').all(object);
  } finally {
    store.close();
  }
}

/** Command, object, flags, what the row holds after, and how many rows are amended. */
const CASES: Array<[command: string, object: string, args: string[], after: Record<string, unknown>, amended: number]> = [
  ['stored-expressions', 'rw_expr', [], { twice: 6, thrice: 9 }, 1],
  ['option-codes', 'rw_opt', [], { level: 'true', score: 1 }, 1],
  ['unit-codes', 'rw_unit', ['--field', 'uom', '--map-file', 'units.json'], { uom: 'KGM', score: 1 }, 1],
  ['record-currency-codes', 'rw_cur', ['--field', 'amount', '--code', 'USD'], { currency_code: 'USD', score: 1 }, 1],
  ['recompute-home-amounts', 'rw_home', [], { amount_home: 5, amount_rate: 1 }, 1],
  ['recompute-base-quantities', 'rw_base', [], { base_quantity: 1.5, base_factor: 0.001 }, 1],
  ['summary-nulls', 'rw_sum', [], { item_count: 1, busy: 1 }, 1],
  ['text-scalars', 'rw_txt', [], { body: '42', score: 1 }, 1],
  // No checkpoint holds a file field, so the row owes no amendment: it only has to keep its `updated_at`.
  ['files-to-references', 'rw_file', [], { doc: '"f1"' }, 0],
];

const dry = {} as Record<string, Run>;
const applied = {} as Record<string, Run>;
const runs = {} as Record<'unlocked' | 'options' | 'sumDry' | 'sum' | 'raced' | 'ruled' | 'ruledAgain' | 'again' | 'text' | 'filesDry' | 'files' | 'verified', Run>;

const amendments = {} as Record<'ruled' | 'ruledAgain', any[]>;

beforeAll(async () => {
  if (!existsSync(BUILT_COMMAND)) {
    throw new Error(`packages/cli is not built: ${BUILT_COMMAND} does not exist. Run: pnpm exec turbo run build --filter=@objectstack/cli`);
  }
  dir = mkdtempSync(join(tmpdir(), 'os-sealed-computed-'));
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'units.json'), JSON.stringify({ kg: 'KGM' }));
  const artifact = join(dir, 'dist', 'objectstack.json');
  base = join(dir, 'base.db');
  db = join(dir, 'app.db');

  writeFileSync(artifact, JSON.stringify(app(false)));
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', SEAL_CHILD], {
    cwd: CLI_ROOT, env: childEnv({ FIXTURE_PROJECT: dir, FIXTURE_DB: base }), encoding: 'utf8', timeout: RUN_BUDGET_MS,
  });
  expect(String(child.stderr).slice(-3000)).toContain('[fixture] sealed {"checkpoints":12}');
  writeFileSync(artifact, JSON.stringify(app(true)));
  copyFileSync(base, db);

  // The dry runs write nothing, so three at a time read one file.
  const queue = [...CASES];
  await Promise.all([1, 2, 3].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [command, object, args] = next;
      dry[command] = await migrate(base, command, '--object', object, ...args, '--json');
    }
  }));
  // The row as another session edits it, right after the write's own statement.
  raced = join(dir, 'raced.db');
  copyFileSync(base, raced);
  const store = new Database(raced);
  store.exec('CREATE TRIGGER theirs AFTER UPDATE OF twice ON rw_expr WHEN NEW.twice IS NOT NULL BEGIN UPDATE rw_expr SET qty = 4 WHERE id = NEW.id; END');
  store.close();
  runs.raced = await migrate(raced, 'stored-expressions', '--object', 'rw_expr', ...APPLY, '--json');
  ruled = join(dir, 'ruled.db');
  copyFileSync(base, ruled);
  for (const name of ['ruled', 'ruledAgain'] as const) {
    runs[name] = await migrate(ruled, 'stored-expressions', '--object', 'rw_rule', ...APPLY, '--json');
    amendments[name] = amendmentsOf(ruled, 'rw_rule');
  }
  runs.unlocked = await migrate(db, 'option-codes', '--object', 'rw_opt', '--apply', '--yes', '--json');
  // The whole deployment: a row to amend, one to refuse, and one of an object without a seal.
  runs.options = await migrate(db, 'option-codes', ...APPLY, '--json');
  runs.sumDry = await migrate(db, 'summary-nulls', '--json');
  runs.sum = await migrate(db, 'summary-nulls', ...APPLY, '--json');
  const whole: Record<string, Run> = { 'option-codes': runs.options, 'summary-nulls': runs.sum };
  for (const [command, object, args] of CASES) {
    applied[command] = whole[command] ?? await migrate(db, command, '--object', object, ...args, ...APPLY, '--json');
  }
  runs.again = await migrate(db, 'option-codes', '--object', 'rw_opt', '--apply', '--yes', '--json');
  runs.text = await migrate(db, 'text-scalars', '--object', 'rw_was');
  runs.filesDry = await migrate(db, 'files-to-references', '--json');
  runs.files = await migrate(db, 'files-to-references', ...APPLY, '--json');
  runs.verified = await cli('audit', 'verify', '--database-url', `file:${db}`, '--json');
}, HOOK_TIMEOUT_MS);

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('os migrate commands that rewrite through the engine, on a sealed object', () => {
  it.each(CASES)('%s: the dry run decides the row of %s, exit 0', (command, _object, _args, _after, amended) => {
    expect(sealedOf(dry[command]), dry[command].stdout + dry[command].stderr).toMatchObject({ amended, refused: [], signing: { signer: 'local' } });
    expect(dry[command].code).toBe(0);
  });

  it.each(CASES)('%s --apply: the row of %s is rewritten, and keeps the updated_at that was sealed', (command, object, _args, after, amended) => {
    expect(sealedOf(applied[command]), applied[command].stdout + applied[command].stderr).toMatchObject({ amended });
    const was = rowOf(base, object);
    expect(rowOf(db, object)).toEqual({ ...was, ...after });
    if (command !== 'option-codes') expect(applied[command].code).toBe(0);
  });

  it('os audit verify reads each amended row redacted, and the rows retyped since the seal modified, as before any run', () => {
    const verdicts = doc(runs.verified).report.rows.map((row: any) => `${row.object} ${row.verdict}`).sort();
    expect(verdicts).toEqual([...CASES.filter(([, , , , amended]) => amended > 0).map(([, object]) => `${object} redacted`), 'rw_was modified'].sort());
  });

  it('--apply without --sealer-stopped is refused on SQLite before any row is rewritten, exit 1', () => {
    expect(doc(runs.unlocked).error).toContain('--sealer-stopped');
    expect(runs.unlocked.code).toBe(1);
  });

  it('a value sealed in clear is refused, counted and named, exit 1; the object without a seal is rewritten as before', () => {
    expect(doc(runs.options).report).toMatchObject({
      rewriteValues: 3,
      rewritten: 2,
      failures: [],
      sealed: { refused: [{ object: 'rw_clear', recordId: 'r1', fields: ['level'], error: expect.stringContaining("column 'level' is sealed in clear") }] },
    });
    expect(runs.options.code).toBe(1);
    expect(rowOf(db, 'rw_clear')).toEqual(rowOf(base, 'rw_clear'));
    expect(rowOf(db, 'rw_open').level).toBe('true');
  });

  it('--apply names what the dry run names, an object it has nothing to write on included', () => {
    for (const run of [runs.sumDry, runs.sum]) {
      expect(doc(run).report, run.stdout + run.stderr).toMatchObject({ skippedUndefinedOnEmpty: ['rw_max.top (max)'], sealed: { amended: 1 } });
    }
  });

  it('a row another session edits during the write keeps that edit, what the run wrote is put back, and the run stops, exit 1', () => {
    expect(doc(runs.raced).error).toContain('What this run wrote was put back. Changed by something else, and left so: qty.');
    expect(runs.raced.code).toBe(1);
    expect(rowOf(raced, 'rw_expr')).toEqual({ ...rowOf(base, 'rw_expr'), qty: 4 });
  });

  it('a row a validation rule refuses stays, exit 1, its amendment stored; a second run is refused the same way and stores no second one', () => {
    for (const run of [runs.ruled, runs.ruledAgain]) {
      expect(doc(run).report, run.stdout + run.stderr).toMatchObject({
        writtenRows: 0,
        failures: [{ object: 'rw_rule', recordId: 'r1', error: expect.stringContaining('Three is not a quantity here.') }],
        sealed: { amended: 0 },
      });
      expect(run.code).toBe(1);
    }
    expect(rowOf(ruled, 'rw_rule')).toEqual(rowOf(base, 'rw_rule'));
    expect(amendments.ruled).toMatchObject([{ row_id: 'r1', column_name: 'twice' }]);
    expect(amendments.ruledAgain).toEqual(amendments.ruled);
  });

  it('a second run finds nothing to amend, and needs no --sealer-stopped, exit 0', () => {
    expect(doc(runs.again).report).toMatchObject({ rewriteValues: 0 });
    expect(sealedOf(runs.again)).toBeUndefined();
    expect(runs.again.code).toBe(0);
  });

  it('a row whose field was retyped after the seal is named as one no run can fix, exit 1', () => {
    expect(runs.text.stdout + runs.text.stderr).toContain('Sealed row rw_was r1 (body) would not be rewritten');
    expect(runs.text.stdout + runs.text.stderr).toContain('is refused on every run: this command cannot fix it');
    expect(runs.text.code).toBe(1);
  });

  it.each(['filesDry', 'files'] as const)('%s: a refused file value keeps the flag from being recorded, and no byte of it is uploaded, exit 1', (name) => {
    expect(doc(runs[name])).toMatchObject({
      gatePassed: false,
      gateFailures: [expect.stringContaining('1 record(s) hold a file value this run may not convert')],
      backfill: { converted: 0 },
      sealed: { amended: 0, refused: [{ object: 'rw_was', recordId: 'r1', fields: ['doc'] }] },
    });
    expect(doc(runs[name]).flag?.verified_at ?? null).toBeNull();
    expect(runs[name].code).toBe(1);
    expect(rowOf(db, 'rw_was')).toEqual(rowOf(base, 'rw_was'));
    expect(existsSync(join(dir, 'files', 'user'))).toBe(false);
  });
});
