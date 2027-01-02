// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os run` from the source of an app: what it prints on standard output, the
 * place in `src/logic/` a failure is traced to without a build, and the exit
 * code. What one run does is `packages/verify/src/item-run.test.ts`'s.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Run from '../src/commands/run';
import { linkSpec } from './helpers/define-stack-fixture.js';

// The dist-resolved deps the command reaches through dynamic `import()`s, paid
// for at module load (`scripts/check-test-source-alias.mjs`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata-protocol';
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/migrations';

let report = '';
vi.mock('../src/utils/json-stdout.js', () => ({
  reserveStdoutForJson: () => () => {},
  isStdoutReserved: () => true,
  writeStdoutDirect: async (text: string) => {
    report += text;
  },
}));

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const TIMEOUT = 60_000;

const FILES: Record<string, string> = {
  'src/logic/note.ts': [
    'const price = (rates: { rate: number } | undefined, qty: number): number => {',
    "  return '😀😀😀😀😀😀'.length * qty * rates!.rate;",
    '};',
    '',
    'export async function keep(ctx: any): Promise<void> {',
    "  ctx.log.info('asked', { qty: ctx.previous.qty });",
    "  if (ctx.previous.qty === 0) price(undefined, 1);",
    "  throw new Error('This note is kept.');",
    '}',
    '',
    'export const double = async (_input: unknown, ctx: any) => ({ twice: ctx.record.qty * 2 });',
    '',
    '// One block of 40 MB: more than the default limit of 32 MB.',
    'export async function large(): Promise<void> {',
    '  const block = new Uint8Array(40 * 1024 * 1024);',
    "  if (block.length === 0) throw new Error('empty');",
    '}',
  ].join('\n'),
  'objectstack.config.ts': `import { defineStack } from '@objectstack/spec';
import { defineHook } from '@objectstack/spec/data';
import { defineAction } from '@objectstack/spec/ui';
import { double, keep, large } from './src/logic/note.js';

export default defineStack({
  manifest: { id: 'com.example.run-one', name: 'Run one', namespace: 'ro', version: '1.0.0', type: 'app' },
  objects: [{
    name: 'ro_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
    fields: { qty: { type: 'number', label: 'Quantity' } },
  }],
  data: [{ object: 'ro_note', externalId: 'qty', records: [{ qty: 0 }, { qty: 21 }] }],
  hooks: [defineHook({ name: 'ro_keep', object: 'ro_note', events: ['beforeDelete'], handler: keep, capabilities: ['log'] })],
  actions: [defineAction({ name: 'ro_double', label: 'Double', objectName: 'ro_note', type: 'script', handler: double, capabilities: [], locations: ['record_page'] })],
  jobs: [
    { name: 'ro_quiet', label: 'Quiet', schedule: { type: 'cron', expression: '0 1 * * *' }, body: { language: 'js', source: 'return;', capabilities: [] } },
    { name: 'ro_large', label: 'Large', schedule: { type: 'cron', expression: '0 2 * * *' }, handler: large, capabilities: [], memoryMb: 64 },
    { name: 'ro_large_default', label: 'Large, default limit', schedule: { type: 'cron', expression: '0 3 * * *' }, handler: large, capabilities: [] },
  ],
});
`,
};

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-run-'));
  mkdirSync(join(dir, 'src/logic'), { recursive: true });
  for (const [file, text] of Object.entries(FILES)) writeFileSync(join(dir, file), text);
  linkSpec(dir);
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; report: string }> {
  report = '';
  vi.stubEnv('OS_LOG_LEVEL', 'silent');
  try {
    await Run.run([...argv, '--app', join(dir, 'objectstack.config.ts')], { root: CLI_ROOT });
    return { code: 0, report };
  } catch (error) {
    const exit = (error as { oclif?: { exit?: unknown } }).oclif?.exit;
    if (typeof exit !== 'number') throw error;
    return { code: exit, report };
  }
}

describe('os run', () => {
  it('says first that it deletes, then the log and the refusal, and exits 1', async () => {
    const { code, report } = await run('hook', 'ro_keep', '--record', '{"qty":21}');
    expect(code).toBe(1);
    const lines = report.split('\n');
    expect(lines[0]).toMatch(/^hook ro_keep, by a DELETE of ro_note \S+, as the development admin$/);
    expect(lines[1]).toBe('  info  asked {"qty":21}');
    expect(lines[2]).toMatch(/^✗ refused in \d+ ms$/);
    expect(lines[3]).toMatch(/400: This note is kept\.$/);
    expect(lines[4]).toContain('at src/logic/note.ts:8:');
  }, TIMEOUT);

  it('traces a crash to the file and line of the source, with its callers', async () => {
    const { code, report } = await run('hook', 'ro_keep', '--record', '{"qty":0}');
    expect(code).toBe(1);
    expect(report).toMatch(/✗ failed in/);
    expect(report).toMatch(/at src\/logic\/note\.ts:2:40 \(hook 'ro_keep'\)/);
    expect(report).toMatch(/called from src\/logic\/note\.ts:7:\d+/);
  }, TIMEOUT);

  it('prints one JSON document, exits 0 for a run that was accepted, and builds nothing', async () => {
    const { code, report } = await run('action', 'ro_double', '--record', '{"qty":21}', '--json');
    expect(code).toBe(0);
    const answer = JSON.parse(report);
    expect(answer).toMatchObject({ kind: 'action', object: 'ro_note', verdict: 'completed' });
    expect(JSON.stringify(answer.result)).toContain('"twice":42');
    expect(existsSync(join(dir, 'dist'))).toBe(false);
  }, TIMEOUT);

  it('runs a job', async () => {
    const { code, report } = await run('job', 'ro_quiet');
    expect(code).toBe(0);
    expect(report).toMatch(/^job ro_quiet, as system\n(  writes to platform objects: .*\n)?✓ completed in \d+ ms\n/);
  }, TIMEOUT);

  it('runs a job within the memory limit that stands beside its function', async () => {
    const allowed = await run('job', 'ro_large', '--json');
    expect(JSON.parse(allowed.report)).toMatchObject({ verdict: 'completed' });
    const short = await run('job', 'ro_large_default', '--json');
    expect(short.code).toBe(1);
    expect(short.report).toMatch(/out of memory/i);
  }, TIMEOUT);

  it('refuses a name that the app does not have, and names one that is near', async () => {
    const { code, report } = await run('hook', 'ro_kep', '--json');
    expect(code).toBe(1);
    expect(JSON.parse(report)).toEqual({ error: "this app has no hook 'ro_kep'; did you mean ro_note.ro_keep", code: 'INVALID_REQUEST' });
  }, TIMEOUT);
});
