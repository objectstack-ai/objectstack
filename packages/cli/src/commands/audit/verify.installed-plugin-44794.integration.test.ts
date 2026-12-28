// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 160 — spawns the real producer once per single-cause fixture: one sealing child, then the built CLI once per fixture: a plugin installed (os audit verify untouched and tampered) and disabled, a package on a deployment with no config (untouched and tampered), and --expect-signer over two hosts with a plugin that may register a signer (untouched and tampered) and a statement this run contradicts, each way; split from a file that read 200.85 s in CI (scheduled run 51840539085) and 81.2 s locally; this half reads 49.4 s locally, so 122 s x 1.25, rounded up

/**
 * `os audit verify` over the sealed ledger of a plugin or a package that is
 * INSTALLED into a deployment, and `--expect-signer` (#44794). The plugins a
 * config lists are in `verify.host-plugin-44794.integration.test.ts`. The
 * real command, spawned from the shipped entry. Pinned:
 *
 *   1. the same plugin installed with `os plugin install` is checked as one of
 *      the config is, and once it is disabled the signer is not known (exit 2);
 *   2. an installed package that a deployment with no project config serves is
 *      checked;
 *   3. `--expect-signer` states the signer. With `local`, a host with a disabled
 *      installed plugin and one whose own plugin hooks a phase this run does not
 *      reach get their verdict (exit 0, then 1), and a registered signer is
 *      refused (exit 2); with `registered`, a run that holds none gives no
 *      verdict (exit 2).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { MANIFEST_FILENAME, computeIntegrity, createTarGz, type ArchiveFile } from '../../utils/osplugin.js';
import { HOOK_TIMEOUT_MS, LEDGER, PLUGIN, cli, doc, project, removeProjects, run, sealedHost, tamper, type Run } from '../../utils/__tests__/audit-verify-host-plugin.js';

// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/runtime';

let host: string;
/** The host's sealed database, and a copy with a row changed and a row deleted. */
let db: string;
let tampered: string;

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

beforeAll(() => {
  const fixture = sealedHost();
  ({ host, db } = fixture);
  if (fixture.sealed !== '[fixture] sealed {"checkpoints":1}') throw new Error(`the ledger was not sealed\n${fixture.sealed}`);
  tampered = join(host, 'tampered.db');
  copyFileSync(db, tampered);
  tamper(new Database(tampered));
}, HOOK_TIMEOUT_MS);

afterAll(removeProjects);

describe('os audit verify checks a sealed object an installed plugin or package declares (#44794)', () => {
  const runs = {} as Record<'install' | 'installed' | 'installedTampered' | 'disable' | 'disabled' | 'bare' | 'bareTampered', Run>;

  beforeAll(async () => {
    const over = (file: string) => ['--database-url', `file:${file}`];

    // The same plugin, installed with `os plugin install` and in no config.
    const installed = project('export default { plugins: [] };\n');
    const home = { OS_HOME: join(installed, 'home') };
    runs.install = await cli(installed, ['plugin', 'install', artifact(installed), '--trust-unsigned', '--json'], home);
    runs.installed = await run(installed, [...over(db), '--json'], home);
    runs.installedTampered = await run(installed, [...over(tampered), '--json'], home);
    runs.disable = await cli(installed, ['plugin', 'disable', 'com.example.os44794.ledger', '--json'], home);
    runs.disabled = await run(installed, over(tampered), home);

    // `os start` alone: no config and no artifact, and a package installed into it.
    const bare = project(null);
    const bareHome = { OS_HOME: join(bare, 'home') };
    installPackage(bareHome.OS_HOME);
    runs.bare = await run(bare, [...over(db), '--json'], bareHome);
    runs.bareTampered = await run(bare, [...over(tampered), '--json'], bareHome);
  }, HOOK_TIMEOUT_MS);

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
});

describe('os audit verify --expect-signer: the operator states who signs (#44794)', () => {
  const OTHER = 'com.example.os44794.other';
  const statedRuns = {} as Record<
    'disable' | 'besideDisabled' | 'besideDisabledTampered' | 'lateHook' | 'lateHookTampered' | 'noneRegistered' | 'confirmed' | 'contradicted',
    Run
  >;
  const verdicts = (r: Run) => doc(r).report.rows.map((row: any) => [row.object, row.row, row.verdict]);

  beforeAll(async () => {
    /** The bundle of a run that passes: the keys a registered signer pins. */
    const pins = join(host, 'untouched.proof.json');
    const over = (file: string, expected: string) => ['--database-url', `file:${file}`, '--expect-signer', expected, '--json'];

    // The host, its ledger's plugin in the config, beside an installed plugin that has nothing to do with it and is disabled.
    const home = { OS_HOME: join(host, 'home-beside-disabled') };
    const bystander = artifact(host, OTHER, `export default { name: '${OTHER}', version: '1.0.0', type: 'standard', async init() {}, async start() {} };\n`);
    const install = await cli(host, ['plugin', 'install', bystander, '--trust-unsigned', '--json'], home);
    if (install.code !== 0) throw new Error(`the bystander was not installed\n${install.stdout}${install.stderr}`);
    statedRuns.disable = await cli(host, ['plugin', 'disable', OTHER, '--json'], home);
    statedRuns.besideDisabled = await run(host, [...over(db, 'local'), '--out', pins], home);
    statedRuns.besideDisabledTampered = await run(host, over(tampered, 'local'), home);

    const lateHook = { FIXTURE_LATE_HOOK: '1' };
    statedRuns.lateHook = await run(host, over(db, 'local'), lateHook);
    statedRuns.lateHookTampered = await run(host, over(tampered, 'local'), lateHook);

    // On a host where no plugin leaves the signer open: without the flag it gets a verdict (case 1 of the config file).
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
