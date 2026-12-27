// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta`: the data migrations a chain crossing into protocol 17
 * leaves for each deployment are listed by the field classes the author's own
 * metadata declares. An app installed on a deployment (`os package install`,
 * Setup) is not in the project, and its fields call for the same migrations,
 * so the advice names the rest of them for such a deployment, on both faces:
 * `--json` as `installedAppsDataMigrations`, present only when the crossing
 * leaves one out, and the human run after the project's own.
 *
 * In-process over `MigrateMeta.run`: no process is spawned and no kernel is
 * booted, so this file sits in the `unit` tier by behaviour.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { FILE_REFERENCES_MIGRATION_ID, VALUE_SHAPES_MIGRATION_ID } from '@objectstack/spec/system';
import MigrateMeta from '../src/commands/migrate/meta.js';
// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD: the
// source under test reaches them through dynamic `import()`s (`scripts/check-test-source-alias.mjs`).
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

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const RUN_TIMEOUT = 60_000;

const withFields = (fields: string) => `
  export default {
    name: 'iadm_probe', label: 'Installed apps DM probe',
    objects: [{ name: 'iadm_thing', label: 'Thing', fields: { ${fields} } }],
  };
`;
const CONFIGS = {
  media: withFields(`cover: { type: 'image', label: 'Cover' }`),
  plain: withFields(`title: { type: 'text', label: 'Title' }`),
};

let dir: string;

/** Run the real command in-process over one of {@link CONFIGS}: what it printed, and the payload under `--json`. */
async function runMeta(config: keyof typeof CONFIGS, flags: string[]): Promise<string> {
  const out: string[] = [];
  const priorExitCode = process.exitCode;
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    out.push(String(chunk));
    const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
    done?.();
    return true;
  }) as never);
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await MigrateMeta.run([join(dir, config, 'objectstack.config.ts'), ...flags], { root: CLI_ROOT });
  } finally {
    write.mockRestore();
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
    process.exitCode = priorExitCode;
  }
  return stripVTControlCharacters(out.join('\n'));
}

const ids = (list: Array<{ id: string }> | undefined) => list?.map((m) => m.id);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-meta-installed-apps-dm-'));
  for (const [name, body] of Object.entries(CONFIGS)) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'objectstack.config.ts'), body);
  }
});

afterAll(() => {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('os migrate meta names the data migrations a deployment\'s installed apps may need', () => {
  it('a project that declares neither field class: both, for a deployment with installed apps', async () => {
    const payload = JSON.parse(await runMeta('plain', ['--from', '16', '--json']));
    expect(payload.dataMigrations).toEqual([]);
    expect(ids(payload.installedAppsDataMigrations)).toEqual([FILE_REFERENCES_MIGRATION_ID, VALUE_SHAPES_MIGRATION_ID]);
  }, RUN_TIMEOUT);

  it('a project with a media field: its own migration, and the other for installed apps', async () => {
    const payload = JSON.parse(await runMeta('media', ['--from', '16', '--json']));
    expect(ids(payload.dataMigrations)).toEqual([FILE_REFERENCES_MIGRATION_ID]);
    expect(ids(payload.installedAppsDataMigrations)).toEqual([VALUE_SHAPES_MIGRATION_ID]);
  }, RUN_TIMEOUT);

  it('a chain that does not cross into 17 carries no such member (the control)', async () => {
    const payload = JSON.parse(await runMeta('plain', ['--from', '17', '--json']));
    expect(payload.dataMigrations).toEqual([]);
    expect(payload).not.toHaveProperty('installedAppsDataMigrations');
  }, RUN_TIMEOUT);

  it('the human run names them after the project\'s own, as advice for installed apps', async () => {
    const printed = await runMeta('media', ['--from', '16']);
    const own = printed.indexOf('Then, against each deployment\'s database:');
    const installed = printed.indexOf('Also, against a deployment with an app installed on it (os package install, Setup)');
    expect(own).toBeGreaterThanOrEqual(0);
    expect(installed).toBeGreaterThan(own);
    expect(printed.slice(own, installed)).toContain('os migrate files-to-references');
    expect(printed.slice(installed)).toContain('os migrate value-shapes');
  }, RUN_TIMEOUT);
});
