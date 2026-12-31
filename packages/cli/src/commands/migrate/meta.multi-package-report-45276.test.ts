// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45276 — `os migrate meta` on a multi-package stack
 * (`composeStacks([…], { manifest: 'preserve' })`) reports what is left after
 * the chain, for every package, as it does for a one-package stack. It used to
 * end on the first refused package with "… is not a package entry", with no
 * report and nothing written: the advice on data migrations read the package
 * bodies through the resolver that refuses them.
 *
 * In-process over the real command, against a temp project that links the real
 * `@objectstack/spec`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import MigrateMeta from './meta.js';
// The packages the command reaches through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '../../../..');
const SPEC_ROOT = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));

/** A child object of package `id`, whose parent `shop_customer` is in the package `com.example.shop`. */
const childPackage = (id: string, object: string, extra = '') => `defineStack({
  manifest: {
    id: 'com.example.shop.${id}', namespace: 'shop', name: '${id}', version: '1.0.0', type: 'module',
    dependencies: { 'com.example.shop': '^1.0.0' },
  },
  objects: [{
    name: '${object}', label: '${object}', sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },${extra}
      shop_customer: { type: 'lookup', reference: 'shop_customer', label: 'Customer', relatedList: 'primary' },
    },
  }],
})`;

/**
 * Two packages keep a refusal the chain cannot repair: the parent of their
 * `relatedList: 'primary'` is in another package. The third holds parent and
 * child, so its key is converted.
 */
const CONFIG = `import { composeStacks, defineStack } from '@objectstack/spec';

const app = defineStack({
  manifest: { id: 'com.example.shop', namespace: 'shop', name: 'Shop', version: '1.0.0', type: 'app' },
  objects: [
    { name: 'shop_customer', label: 'Customer', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    {
      name: 'shop_visit', label: 'Visit', sharingModel: 'private',
      fields: {
        name: { type: 'text', label: 'Name' },
        shop_customer: { type: 'lookup', reference: 'shop_customer', label: 'Customer', relatedList: 'primary' },
      },
    },
  ],
});
const orders = ${childPackage('orders', 'shop_order', "\n      photo: { type: 'image', label: 'Photo' },")};
const bills = ${childPackage('bills', 'shop_bill')};

export default composeStacks([orders, bills, app], { manifest: 'preserve' });
`;

let dir: string;
const config = () => join(dir, 'objectstack.config.ts');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-45276-'));
  mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
  symlinkSync(SPEC_ROOT, join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'shop', type: 'module', private: true }));
  writeFileSync(config(), CONFIG);
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** Run the real command and answer its stdout and exit code. */
async function runMeta(...flags: string[]): Promise<{ stdout: string; exitCode: number }> {
  const out: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    out.push(String(chunk));
    (rest.find((r) => typeof r === 'function') as (() => void) | undefined)?.();
    return true;
  }) as never);
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(`${a.join(' ')}\n`); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let exitCode = 0;
  try {
    await MigrateMeta.run([config(), ...flags], { root: CLI_ROOT });
    exitCode = Number(process.exitCode ?? 0);
  } catch (error: any) {
    if (typeof error?.oclif?.exit !== 'number') throw error;
    exitCode = error.oclif.exit;
  }
  vi.restoreAllMocks();
  return { stdout: stripVTControlCharacters(out.join('')), exitCode };
}

/** The refusals of the two packages, by the path the report prints. */
const REFUSED = [
  'packages.0.manifest.objects.0.fields.shop_customer.relatedList',
  'packages.1.manifest.objects.0.fields.shop_customer.relatedList',
];

describe('os migrate meta on a multi-package stack with refusals left after the chain (objectstack#45276)', () => {
  it('prints the report: the refusal of every package, and the edit that applies', async () => {
    const { stdout, exitCode } = await runMeta('--from', '19.0');
    expect(stdout).not.toContain('is not a package entry');
    expect(stdout).toContain('2 refusals left after the chain');
    for (const path of REFUSED) expect(stdout).toContain(path);
    expect(stdout).toContain('packages[2].manifest.objects[1].fields.shop_customer');
    expect(exitCode).toBe(0);
  }, 120_000);

  it('--json carries the whole payload, and still advises on the fields a package body declares', async () => {
    const { stdout, exitCode } = await runMeta('--from', '16', '--json');
    const payload = JSON.parse(stdout);
    expect(payload).not.toHaveProperty('error');
    expect(payload.schemaValid).toBe(false);
    expect(payload.applied.length).toBeGreaterThan(0);
    // `photo` (an image) and the lookups are in package bodies; the stack has no object at its top level.
    expect(payload.dataMigrations.map((m: { command: string }) => m.command))
      .toEqual(['os migrate files-to-references', 'os migrate value-shapes']);
    expect(exitCode).toBe(0);
  }, 120_000);

  it('--write writes the edit that applies and leaves the refused packages to the author', async () => {
    await runMeta('--from', '19.0', '--write');
    const written = readFileSync(config(), 'utf8');
    const key = "relatedList: 'primary'";
    expect(CONFIG.split(key)).toHaveLength(4);
    expect(written.split(key)).toHaveLength(3);
    expect(written.slice(written.indexOf('const orders')).split(key)).toHaveLength(3);
  }, 120_000);
});
