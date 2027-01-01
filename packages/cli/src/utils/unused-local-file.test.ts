// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47541] When the boot of a writing command opens the local file in memory,
 * and when it is made again with the file. What each command leaves on disk is
 * held by `schema-migrate.one-shot-family.integration.test.ts`.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@objectstack/runtime';
import '@objectstack/metadata-core';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/cloud-connection';
import '@objectstack/service-datasource';
import type { SchemaStack, SchemaStackBoot } from './schema-migrate.js';
import { bootWithoutUnusedLocalFile } from './unused-local-file.js';

const ENV = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'] as const;
const saved: Record<string, string | undefined> = {};
let dir: string;
const localFile = (): string => join(dir, '.objectstack', 'data', 'objectstack.db');
const write = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const artifact = (rules: object[]): void => write(join(dir, 'dist', 'objectstack.json'), JSON.stringify({
  manifest: { id: 'com.example.fx47541', name: 'fx47541', version: '0.0.0', type: 'app' },
  datasources: [{ name: 'home', driver: 'postgres', config: { host: '127.0.0.1', port: 5432, database: 'crm' } }],
  datasourceMapping: rules,
}));
const HOME = { default: true, datasource: 'home' };

/** Runs it over a boot that ends with `found`: how the primary was opened each time, and the shutdowns. */
async function boots(
  opts: Partial<SchemaStackBoot> = {},
  found: { declaredDefault?: { localObjects: boolean }; during?: () => void } = { declaredDefault: { localObjects: false } },
): Promise<{ primaries: string[]; shutdowns: number }> {
  const primaries: string[] = [];
  const shutdown = vi.fn(async () => {});
  await bootWithoutUnusedLocalFile({ jsonOutput: false, projectRoot: dir, ...opts }, async (_opts, primary) => {
    primaries.push(primary?.inMemory ? 'memory' : 'file');
    found.during?.();
    return { declaredDefault: found.declaredDefault, shutdown } as unknown as SchemaStack;
  });
  return { primaries, shutdowns: shutdown.mock.calls.length };
}

beforeEach(() => {
  for (const key of ENV) { saved[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-47541-'));
});
afterEach(() => {
  for (const key of ENV) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  rmSync(dir, { recursive: true, force: true });
});

describe('bootWithoutUnusedLocalFile', () => {
  it('opens the local file in memory where the declared default takes every object', async () => {
    artifact([HOME]);
    expect(await boots()).toEqual({ primaries: ['memory'], shutdowns: 0 });
  });

  it.each<[string, () => Partial<SchemaStackBoot> | void]>([
    ['the project declares no default datasource', () => artifact([])],
    ['a rule sends objects to the local file', () => artifact([{ objectPattern: 'a_*', datasource: 'default', priority: 1 }, HOME])],
    ['the local file is there', () => { artifact([HOME]); write(localFile(), ''); }],
    ['the operator named the database', () => { artifact([HOME]); return { databaseUrl: 'file:./named.db' }; }],
    ['the command creates that file', () => { artifact([HOME]); return { createsLocalFile: true }; }],
    ['the run is read-only and has its own answer', () => { artifact([HOME]); return { readOnlyProbe: true }; }],
    ['the build output is at a URL', () => { process.env.OS_ARTIFACT_PATH = 'https://example.com/objectstack.json'; }],
  ])('boots once and plainly where %s', async (_case, arrange) => {
    expect(await boots(arrange() ?? {})).toEqual({ primaries: ['file'], shutdowns: 0 });
  });

  // ⛔ Never a write to the stand-in: the engine has the last word.
  it.each<[string, Parameters<typeof boots>[1]]>([
    ['an object is bound to the local file after all', { declaredDefault: { localObjects: true } }],
    ['the objects are in no declared database after all', {}],
    ['the declared database is that very file', { declaredDefault: { localObjects: false }, during: () => write(localFile(), '') }],
  ])('boots again with the file where %s', async (_case, found) => {
    artifact([HOME]);
    expect(await boots({}, found)).toEqual({ primaries: ['memory', 'file'], shutdowns: 1 });
  });
});
