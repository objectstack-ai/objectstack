// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// MEASUREMENT DRAFT

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import MigrateMeta from './meta.js';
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

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const requireFromCli = createRequire(import.meta.url);
const SPEC_PACKAGE_ROOT = dirname(requireFromCli.resolve('@objectstack/spec/package.json'));
let root: string;
let specLink: string;
let caseSeq = 0;

function writeProject(files: Record<string, string>): string {
  const dir = join(root, `case-${++caseSeq}`);
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

async function runMeta(dir: string, flags: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    out.push(String(chunk));
    const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
    done?.();
    return true;
  }) as never);
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
  const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
  let exitCode: number | undefined;
  try {
    await MigrateMeta.run([join(dir, 'objectstack.config.ts'), '--from', '18', ...flags], { root: CLI_ROOT });
  } catch (e: any) {
    if (typeof e?.oclif?.exit !== 'number') throw e;
    exitCode = e.oclif.exit;
  } finally {
    write.mockRestore(); log.mockRestore(); warn.mockRestore(); error.mockRestore();
  }
  return { stdout: stripVTControlCharacters(out.join('\n')), stderr: stripVTControlCharacters(err.join('\n')), exitCode };
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-migrate-meta-partial-'));
  mkdirSync(join(root, 'node_modules', '@objectstack'), { recursive: true });
  specLink = join(root, 'node_modules', '@objectstack', 'spec');
  symlinkSync(SPEC_PACKAGE_ROOT, specLink, 'dir');
});
afterAll(() => {
  try { unlinkSync(specLink); } catch { /* */ }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* */ }
});

const CONFIG = `import { defineStack } from '@objectstack/spec';

function makeAction(name: string, label: string) {
  return { name, label, objectName: 'task', type: 'url', target: 'https://example.com/' + name };
}

export default defineStack({
  manifest: {
    id: 'com.example.partial',
    namespace: 'partial',
    version: '0.1.0',
    type: 'app',
    name: 'Partial',
    engines: { protocol: '^18' },
  },
  objects: [
    { name: 'task', label: 'Task', fields: { name: { type: 'text', label: 'Name' } } },
  ],
  views: [
    {
      list: {
        label: 'All Tasks',
        type: 'grid',
        data: { provider: 'object', object: 'task' },
        columns: [{ field: 'name' }],
        bulkActions: ['approve_task', 'archive_task'],
      },
    },
  ],
  actions: [
    { name: 'approve_task', label: 'Approve', objectName: 'task', type: 'url', target: 'https://example.com/a' },
    makeAction('archive_task', 'Archive'),
    { name: 'open_task', label: 'Open', objectName: 'task', type: 'url', target: 'https://example.com/o', locations: ['list_toolbar'] },
  ],
});
`;

describe('measure', () => {
  it('prints', async () => {
    const dir = writeProject({ 'objectstack.config.ts': CONFIG });
    const dry = await runMeta(dir, []);
    console.info(dry.stdout, dry.stderr, dry.exitCode);
    const run = await runMeta(dir, ['--write']);
    console.info(run.stdout, run.stderr, run.exitCode);
    console.info(readFileSync(join(dir, 'objectstack.config.ts'), 'utf8'));
    const j = await runMeta(dir, ['--write', '--json']);
    console.info(j.stdout);
    expect(1).toBe(1);
  }, 120_000);
});
