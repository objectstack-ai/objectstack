// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#28914] `os package export` — a running deployment's whole ontology,
 * written as installable packages.
 *
 * Drives the real command and the real `@objectstack/client`
 * (`packages.exportAll()`, its `fetch` wrapper and unwrap), stubbing only the
 * credential boundary: `createApiClient` hands back a real `ObjectStackClient`
 * whose `fetch` answers one canned response, as
 * `src/commands/meta/delete-json-error-code.test.ts` does.
 *
 * Pinned:
 *  - one directory per package, numbered in the read's order, each holding the
 *    entry exactly as served, and the install commands printed in that order;
 *  - a package carrying access adjustments an install does not take as they
 *    are is still written as served, gets no install line, and is named in a
 *    warning with each key, what it adjusts, and the Setup pages that redo it;
 *  - what a package holds and its file does not carry is named per package with
 *    the reason (`leftOut`, `withheldMaps`), and one line says what is not part
 *    of a package;
 *  - each written file is what `os package install FILE` sends as its inline
 *    `manifest` (the real install command, its POST captured), so the export
 *    round-trips through the command that consumes it;
 *  - a refusal is printed with its status and code, exits 1, and writes nothing;
 *  - an `--out` directory that already holds files is refused before the read;
 *  - an empty bundle writes nothing and says why;
 *  - a package directory is one path segment directly inside `--out`: an
 *    entry whose id is not one path segment is refused before anything is
 *    written, and an id that is one segment is written whatever its grammar.
 */

import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { ObjectStackClient } from '@objectstack/client';
// The command loads it inside `run()`; paid here, at collection, not inside a case's clocked window.
import '@objectstack/cloud-connection';
import PackageExport, { EXPORTED_PACKAGE_FILE, exportedPackageDirectory, exportedPackagePath, NOT_PART_OF_A_PACKAGE } from '../src/commands/package/export.js';
import PackageInstall from '../src/commands/package/install.js';

const stub = vi.hoisted(() => ({ client: undefined as any, calls: [] as string[] }));

vi.mock('../src/utils/api-client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/api-client.js')>();
  return {
    ...actual,
    createApiClient: async () => ({ client: stub.client, token: 'test-token', baseUrl: 'https://door.test' }),
  };
});

const BASE = {
  id: 'com.acme.crm', name: 'crm', version: '1.2.0', namespace: 'crm',
  objects: [{ name: 'crm_account', label: 'Account', fields: { name: { type: 'text' } } }],
  connectors: [{ name: 'crm_erp', label: 'ERP', type: 'api', provider: 'rest', auth: { type: 'bearer', credentialRef: 'CRM_ERP_TOKEN' } }],
};
const PAIR = {
  id: 'com.acme.crm.custom', name: 'crm-custom', version: '0.1.0', namespace: 'crm_custom',
  dependencies: { 'com.acme.crm': '^1' },
  dashboards: [{ name: 'crm_pulse', label: 'Pulse (customized)', overrides: { package: 'com.acme.crm', basedOn: '1.2.0' } }],
};
const EXT = {
  id: 'com.acme.billing', name: 'billing', version: '2.0.0', namespace: 'billing',
  dependencies: { 'com.acme.crm': '^1' },
  objectExtensions: [{ extend: 'crm_account', fields: { billing_code: { type: 'text' } } }],
};

/** A client whose `fetch` answers one canned response, recording each URL it was asked for. */
function clientAnswering(status: number, body: unknown): ObjectStackClient {
  return new ObjectStackClient({
    baseUrl: 'https://door.test',
    token: 'test-token',
    fetch: async (url: any) => {
      stub.calls.push(String(url));
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    },
  } as any);
}

async function run(command: typeof PackageExport | typeof PackageInstall, argv: string[]): Promise<{ out: string; exit: number | undefined }> {
  const lines: string[] = [];
  const capture = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  vi.spyOn(console, 'log').mockImplementation(capture);
  vi.spyOn(console, 'error').mockImplementation(capture);
  vi.spyOn(console, 'warn').mockImplementation(capture);
  let exit: number | undefined;
  try {
    await command.run(argv);
  } catch (err: any) {
    exit = err?.oclif?.exit ?? 1;
  }
  return { out: lines.join('\n').replace(/\x1b\[[0-9;]*m/g, ''), exit };
}

describe('os package export', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'os-package-export-'));
    stub.calls = [];
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('writes one directory per package, numbered in the order served, each holding its entry as served', async () => {
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE, PAIR, EXT] } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit, r.out).toBeUndefined();
    expect(stub.calls).toEqual(['https://door.test/api/v1/packages/export']);
    expect(readdirSync(out)).toEqual(['01-com.acme.crm', '02-com.acme.crm.custom', '03-com.acme.billing']);
    for (const [i, entry] of [BASE, PAIR, EXT].entries()) {
      const file = join(out, exportedPackageDirectory(i, 3, entry.id), EXPORTED_PACKAGE_FILE);
      expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual(entry);
    }
    // The credential stays the reference it is: written as served, nothing resolved.
    expect(readFileSync(join(out, '01-com.acme.crm', EXPORTED_PACKAGE_FILE), 'utf-8')).toContain('"credentialRef": "CRM_ERP_TOKEN"');
    // The install commands, in the order served.
    const installs = r.out.split('\n').filter((l) => l.trim().startsWith('os package install '));
    expect(installs.map((l) => l.trim())).toEqual([BASE, PAIR, EXT].map((e, i) =>
      `os package install ${join(out, exportedPackageDirectory(i, 3, e.id), EXPORTED_PACKAGE_FILE)}`));
  }, 60_000);

  // [ADR-0168 D3] A package carrying access adjustments an install does not
  // take as they are is written as it came, but never shown as installable:
  // the closing lines name it, each key and what it adjusts, and Setup.
  it('writes a package carrying access adjustments unchanged, gives it no install line, and warns what to remove and redo', async () => {
    const ADJUSTED = {
      id: 'com.example.crm.custom', name: 'crm-custom', version: '0.1.0', namespace: 'crm_custom',
      dependencies: { 'com.acme.crm': '^1' },
      permissionExtensions: [{ extend: 'crm_sales_user', package: 'com.acme.crm', objects: { crm_account: { allowExport: false } } }],
      objectExtensions: [
        { extend: 'crm_account', sharingModel: 'private' },
        { extend: 'crm_case', fields: { crm_tier: { type: 'text' } } },
      ],
    };
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE, ADJUSTED] } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit, r.out).toBeUndefined();
    const baseFile = join(out, '01-com.acme.crm', EXPORTED_PACKAGE_FILE);
    const adjustedFile = join(out, '02-com.example.crm.custom', EXPORTED_PACKAGE_FILE);
    expect(JSON.parse(readFileSync(baseFile, 'utf-8'))).toEqual(BASE);
    expect(JSON.parse(readFileSync(adjustedFile, 'utf-8'))).toEqual(ADJUSTED);
    const installs = r.out.split('\n').filter((l) => l.trim().startsWith('os package install '));
    expect(installs.map((l) => l.trim())).toEqual([`os package install ${baseFile}`]);
    const warning = r.out.slice(r.out.indexOf(`${adjustedFile} carries access adjustments`));
    expect(warning).toContain(`${adjustedFile} carries access adjustments`);
    expect(warning).toContain("`permissionExtensions`: adjustments of the app's permission sets 'crm_sales_user' (refused by every install)");
    expect(warning).toContain("`objectExtensions`: the default visibility (`sharingModel`) of objects 'crm_account' "
      + '(refused unless the target environment already holds the same value)');
    expect(warning).not.toContain("'crm_case'");
    expect(warning).toContain('Installing this file as it is is refused.');
    expect(warning).toContain('Remove `permissionExtensions` and `sharingModel` from each `objectExtensions` row named');
    expect(warning).toContain('Setup → Permission sets');
    expect(warning).toContain('Setup → Access overview');
  }, 60_000);

  it('names, per package, what its file does not carry and why, and what is not part of a package', async () => {
    const base = {
      ...BASE,
      withheldMaps: [{ type: 'connector', name: 'crm_erp', path: 'providerConfig.headers' }],
      leftOut: [
        { type: 'datasource', count: 1, names: ['crm_dw'], reason: 'connection_details' },
        { type: 'external_catalog', count: 2, reason: 'database_snapshot' },
        { type: 'dashboard', count: 1, reason: 'not_readable' },
        { type: 'later_type', count: 1, names: ['x'], reason: 'a_later_reason' },
        { type: 'functions', count: 2, names: ['closeDeal', 'syncDeals'], reason: 'code' },
        { type: 'requires', count: 1, names: ['ai'], reason: 'deployment_settings' },
        { type: 'aLaterKey', count: 1, reason: 'not_supported' },
        { type: 'syncable', count: 1, reason: 'not_supported' },
      ],
    };
    const pair = { ...PAIR, leftOut: [{ type: 'translation', count: 1, names: ['crm_zh_cn'], reason: 'customization_package' }] };
    stub.client = clientAnswering(200, { success: true, data: { packages: [base, pair, EXT] } });
    const out = join(root, 'ontology');
    const r = await run(PackageExport, ['--out', out]);
    expect(r.exit).toBeUndefined();
    const lines = r.out.split('\n').map((l) => l.trim());
    const at = (text: string) => lines.findIndex((l) => l.endsWith(text));
    const baseAt = at('Left out of com.acme.crm:');
    expect(baseAt, r.out).toBeGreaterThan(-1);
    expect(lines.slice(baseAt + 1, baseAt + 10)).toEqual([
      "1 datasource ('crm_dw'): connection details stay in this environment. Set it up again in the target environment.",
      '2 external catalogs: a copy of what a connected database holds. Read the database again in the target environment.',
      '1 dashboard: your account may not open this. Export again with an account that may.',
      "1 later type ('x'): reason given by the runtime: a_later_reason.",
      "2 `functions` ('closeDeal', 'syncDeals'): code cannot travel in this file. It is in the package's own build: install that build to have it.",
      "1 `requires` ('ai'): a setting of the server, not of the package. Set it on the target server.",
      '1 `aLaterKey`: this version of the export cannot carry it. Make it again in the target environment.',
      '1 `syncable`: this file cannot carry it. To keep the package synced on another server, push its files there with `os push`.',
      "`providerConfig.headers` of connector 'crm_erp': it may hold credentials. Enter it again in the target environment.",
    ]);
    const pairAt = at('Left out of com.acme.crm.custom:');
    expect(lines[pairAt + 1]).toBe(
      "1 translation ('crm_zh_cn'): an install of a customization package does not accept this type. Make the change again in the target environment.",
    );
    // A package that left nothing out is not named, and the file is the entry as served.
    expect(r.out).not.toContain('Left out of com.acme.billing');
    expect(JSON.parse(readFileSync(join(out, '01-com.acme.crm', EXPORTED_PACKAGE_FILE), 'utf-8'))).toEqual(base);
    expect(at(NOT_PART_OF_A_PACKAGE), 'the last word').toBeGreaterThan(pairAt);
  });

  it('says that a package is not complete when its file holds items only in part, and names them', async () => {
    const base = { ...BASE, leftOut: [
      { type: 'dashboard', count: 1, reason: 'not_readable' },
      { type: 'action', count: 2, names: ['rate', 'close'], reason: 'served_in_part' },
      { type: 'navigationContributions', count: 1, reason: 'served_in_part' },
    ] };
    stub.client = clientAnswering(200, { success: true, data: { packages: [base, EXT] } });
    const r = await run(PackageExport, ['--out', join(root, 'ontology')]);
    expect(r.exit).toBeUndefined();
    const lines = r.out.split('\n').map((l) => l.trim());
    const at = lines.findIndex((l) => l.endsWith('The export of com.acme.crm is not complete. Left out of com.acme.crm:'));
    expect(at, r.out).toBeGreaterThan(-1);
    const inPart = 'in the file, but without the parts your account may not read. Export again with an account that also holds `manage_metadata`.';
    expect(lines.slice(at + 2, at + 4)).toEqual([`2 actions ('rate', 'close'): ${inPart}`, `1 \`navigationContributions\`: ${inPart}`]);
    expect(r.out.match(/is not complete/g)).toHaveLength(1);
  });

  it('says what is not part of a package even when nothing was left out', async () => {
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE] } });
    const r = await run(PackageExport, ['--out', join(root, 'ontology')]);
    expect(r.out).toContain(NOT_PART_OF_A_PACKAGE);
    expect(r.out).not.toContain('Left out of');
  });

  it('each written file is the manifest `os package install FILE` sends, unchanged', async () => {
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE, PAIR, EXT] } });
    const out = join(root, 'ontology');
    expect((await run(PackageExport, ['--out', out])).exit).toBeUndefined();
    vi.restoreAllMocks();

    for (const [i, entry] of [BASE, PAIR, EXT].entries()) {
      const posted: any[] = [];
      vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
        posted.push(JSON.parse(init.body));
        // [ADR-0146 D3] A pair is answered as the runtime installs it: into
        // its writable pair, never as code (which the command prints as the
        // failure it is).
        const answered = entry === PAIR
          ? { manifestId: entry.id, version: entry.version, customizationPair: { basePackageId: BASE.id, packageId: entry.id, created: true, writable: true }, writtenCount: 0, written: [] }
          : { manifestId: entry.id, version: entry.version, hotLoaded: true };
        return new Response(JSON.stringify({ success: true, data: answered }), { status: 200 });
      }));
      const file = join(out, exportedPackageDirectory(i, 3, entry.id), EXPORTED_PACKAGE_FILE);
      const r = await run(PackageInstall, [file, '--url', 'http://target.test']);
      expect(r.exit, r.out).toBeUndefined();
      expect(posted).toHaveLength(1);
      expect(posted[0].manifest).toEqual(entry);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  }, 60_000);

  it('prints a refusal with its status and code, exits 1, and writes nothing', async () => {
    const message = "The export of package 'com.acme.crm.custom' could not be assembled, so no bundle is answered: metadata store unavailable";
    stub.client = clientAnswering(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit).toBe(1);
    expect(r.out).toContain(`Export refused (503 SERVICE_UNAVAILABLE): ${message}`);
    expect(existsSync(out)).toBe(false);
  }, 60_000);

  it('refuses an --out directory that already holds files, before reading anything', async () => {
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE] } });
    const out = join(root, 'ontology');
    mkdirSync(out);
    writeFileSync(join(out, 'older.json'), '{}');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit).toBe(1);
    expect(r.out).toContain('already holds files');
    expect(stub.calls).toEqual([]);
    expect(readdirSync(out)).toEqual(['older.json']);
  }, 60_000);

  it('writes nothing for an empty bundle, and says the deployment\'s own code carries every package', async () => {
    stub.client = clientAnswering(200, { success: true, data: { packages: [] } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit).toBeUndefined();
    expect(r.out).toContain('Nothing to export');
    expect(existsSync(out)).toBe(false);
  }, 60_000);

  it('refuses an entry that names no package id, writing nothing', async () => {
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE, { name: 'no-id', version: '1.0.0' }] } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit).toBe(1);
    expect(r.out).toContain('Entry 2 of the export names no package id');
    expect(existsSync(out)).toBe(false);
  }, 60_000);

  it.each([
    ['com.acme/crm'],
    ['com.acme\\crm'],
    ['..'],
    ['.'],
    ['com.acme.crm\u0000'],
  ])('a package id that is not one path segment is refused before anything is written', async (id) => {
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE, { ...PAIR, id }] } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit, r.out).toBe(1);
    expect(r.out).toContain('Entry 2 of the export does not name one directory inside');
    expect(r.out).toContain('Nothing was written.');
    expect(readdirSync(root)).toEqual([]);
  }, 60_000);

  it('a package id that is one path segment is written as its own directory inside --out', async () => {
    const id = 'org.example.help-desk';
    stub.client = clientAnswering(200, { success: true, data: { packages: [{ ...BASE, id }] } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit, r.out).toBeUndefined();
    expect(readdirSync(root)).toEqual(['ontology']);
    expect(readdirSync(out)).toEqual([`01-${id}`]);
    expect(JSON.parse(readFileSync(join(out, `01-${id}`, EXPORTED_PACKAGE_FILE), 'utf-8')).id).toBe(id);
  }, 60_000);

  it('an id outside the reverse-domain grammar that is still one path segment is exported', async () => {
    const id = 'Legacy_Pkg';
    stub.client = clientAnswering(200, { success: true, data: { packages: [BASE, { ...PAIR, id }] } });
    const out = join(root, 'ontology');

    const r = await run(PackageExport, ['--out', out]);

    expect(r.exit, r.out).toBeUndefined();
    expect(readdirSync(out)).toEqual(['01-com.acme.crm', `02-${id}`]);
    expect(JSON.parse(readFileSync(join(out, `02-${id}`, EXPORTED_PACKAGE_FILE), 'utf-8')).id).toBe(id);
  }, 60_000);

  it('the directory a package is written to is one segment directly inside the output directory', () => {
    const out = join(root, 'ontology');
    expect(exportedPackagePath(out, 0, 1, 'com.acme.crm')).toBe(join(out, '01-com.acme.crm'));
    expect(exportedPackagePath(out, 0, 1, 'Legacy_Pkg')).toBe(join(out, '01-Legacy_Pkg'));
    for (const id of ['com.acme/crm', 'com.acme\\crm', '.', '..', 'com.acme.crm\u0000']) {
      expect(() => exportedPackagePath(out, 0, 1, id), id).toThrow(/does not name one directory inside/);
    }
  });
});
