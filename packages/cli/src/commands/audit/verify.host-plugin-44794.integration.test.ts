// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 140 — spawns the real producer once per single-cause fixture: one sealing child, then the built CLI's os audit verify once per fixture: untouched, beside plugins that cannot be composed (with and without a registered signer), tampered, plugin removed (live, human and offline bundle), a host of the platform's own plugins, a hook held back, a checkpoint that names no object, a signer that cannot be resolved and an init that throws; split from a file that read 200.85 s in CI (scheduled run 51840539085) and 81.2 s locally; this half reads 45.2 s locally, so 112 s x 1.25, rounded up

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
 *   8. a stored checkpoint that names no object is counted, and the run does
 *      not pass (exit 2, or 1 when something it judged failed too);
 *   9. an installed package that could not be read is named;
 *  10. a host with no signer that lists the platform's own plugins gets its
 *      verdict from the local key, and the verdict says the key was assumed;
 *      one whose own plugin hooks a phase this run does not reach does not
 *      (exit 2).
 *
 * What is installed into a deployment, and `--expect-signer`, are in
 * `verify.installed-plugin-44794.integration.test.ts`: one file ran every
 * command of both, one after the other.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { CLI_ROOT, HOOK_TIMEOUT_MS, LEDGER, doc, project, removeProjects, run, sealedHost, tamper, type Run } from '../../utils/__tests__/audit-verify-host-plugin.js';

let sealed: string;
let hashes: { before: string; after: string };
let started: string;
let boundSigner: unknown;
const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');
const runs = {} as Record<
  | 'untouched' | 'partialSigned' | 'partial' | 'leftOutHuman' | 'brokenInit' | 'brokenSigner' | 'removed' | 'removedHuman' | 'removedOffline'
  | 'unnamedHuman' | 'tampered' | 'standard' | 'lateHook',
  Run
>;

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
  const fixture = sealedHost();
  const { host, db } = fixture;
  sealed = fixture.sealed;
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
  const url = ['--database-url', `file:${db}`];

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
  withoutName(odd);
  runs.unnamedHuman = await run(host, ['--database-url', `file:${odd}`]);

  tamper(new Database(db));
  runs.partial = await run(partial, [...url, '--json'], servedAuth);
  withoutName(db);
  runs.tampered = await run(host, [...url, '--json']);
}, HOOK_TIMEOUT_MS);

afterAll(removeProjects);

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
