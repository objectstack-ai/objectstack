// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --json` names the definitions a `define*` helper still
 * refuses after the chain, in `helperRefusals` (#46919).
 *
 * `schemaValid` is the stack schema's answer. `defineSeed` and `defineStack`
 * also hold rules that schema cannot see, so it can be `true` while the app
 * does not load. The text report counts those definitions; a consumer of the
 * JSON, which is how an assistant runs an upgrade, had nothing but stderr.
 *
 * In-process over the real command (`MigrateMeta.run`), against temp projects
 * that link the real `@objectstack/spec`, so this file sits in the `unit` tier.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import MigrateMeta from '../src/commands/migrate/meta.js';
import { loadConfig } from '../src/utils/config.js';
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

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const SPEC_PACKAGE_ROOT = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));
const RUN_TIMEOUT = 120_000;

let root: string;
let specLink: string;
let caseSeq = 0;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-migrate-meta-helper-refusals-'));
  mkdirSync(join(root, 'node_modules', '@objectstack'), { recursive: true });
  specLink = join(root, 'node_modules', '@objectstack', 'spec');
  symlinkSync(SPEC_PACKAGE_ROOT, specLink, 'dir');
});

afterAll(() => {
  // Unlinked before the recursive remove: it points at the real `packages/spec`.
  try { unlinkSync(specLink); } catch { /* already gone */ }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});

const CONFIG = `import { defineStack } from '@objectstack/spec';
import { Plan } from './src/plan.object';
import { seeds } from './src/seeds';

export default defineStack({
  manifest: { id: 'com.example.seeds', name: 'Seeds', version: '1.0.0', type: 'app' },
  objects: [Plan],
  data: seeds,
});
`;

const PLAN = `import { ObjectSchema } from '@objectstack/spec/data';

export const Plan = ObjectSchema.create({
  name: 'plan',
  label: 'Plan',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' } },
});
`;

/** A seeds module: three lines, then one dataset a line from line 4 on. */
const seeds = (...datasets: string[]) => `import { defineSeed } from '@objectstack/spec/data';
import { Plan } from './plan.object';
export const seeds = [
${datasets.map((d) => `  ${d},\n`).join('')}];
`;

/** The chain repairs this one: it folds the locale tag. */
const REPAIRED = "defineSeed(Plan, { locale: ['zh_CN'], records: [{ name: 'Free' }] })";
/** No conversion repairs these two, and the stack schema accepts both. */
const UNKNOWN_FIELD = "defineSeed(Plan, { records: [{ name: 'Free', colour: 'h4unter2' }] } as any)";
const SELF_DEPENDENT = "defineSeed(Plan, { dependsOn: ['plan'], records: [{ name: 'Free' }] })";

function writeProject(files: Record<string, string>, folder = 'case'): string {
  const dir = join(root, `${folder}-${++caseSeq}`);
  mkdirSync(join(dir, 'src'), { recursive: true });
  for (const [rel, text] of Object.entries({ 'objectstack.config.ts': CONFIG, 'src/plan.object.ts': PLAN, ...files })) {
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

/** Run `os migrate meta --from 18.1 --json`; stdout must be one JSON document. */
async function runJson(dir: string, flags: string[] = []): Promise<{ payload: any; exitCode: number | undefined }> {
  let out = '';
  const priorExitCode = process.exitCode;
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      out += String(chunk);
      (rest.find((r) => typeof r === 'function') as (() => void) | undefined)?.();
      return true;
    }) as never),
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out += `${a.join(' ')}\n`; }),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
  ];
  let exitCode: number | undefined;
  try {
    await MigrateMeta.run([join(dir, 'objectstack.config.ts'), '--from', '18.1', '--json', ...flags], { root: CLI_ROOT });
  } catch (e: any) {
    if (typeof e?.oclif?.exit !== 'number') throw e;
    exitCode = e.oclif.exit;
  } finally {
    for (const spy of spies) spy.mockRestore();
    process.exitCode = priorExitCode;
  }
  return { payload: JSON.parse(out), exitCode };
}

describe('os migrate meta --json over a definition its own helper refuses', () => {
  it('has no helperRefusals when the chain repaired the definition', async () => {
    const dir = writeProject({ 'src/seeds.ts': seeds(REPAIRED) });
    const { payload, exitCode } = await runJson(dir);
    expect(payload.applied).toHaveLength(1);
    expect(payload.schemaValid).toBe(true);
    expect(payload).not.toHaveProperty('helperRefusals');
    expect(exitCode).toBeUndefined();
  }, RUN_TIMEOUT);

  it('lists each one left, with its helper, file, line and reason, and keeps schemaValid and the exit code', async () => {
    const dir = writeProject({ 'src/seeds.ts': seeds(UNKNOWN_FIELD, REPAIRED, SELF_DEPENDENT) });
    const { payload, exitCode } = await runJson(dir);
    expect(payload.schemaValid).toBe(true);
    expect(exitCode).toBeUndefined();
    expect(payload.helperRefusals).toEqual([
      { helper: 'defineSeed', file: 'src/seeds.ts', line: 4, reason: expect.stringContaining('`colour`') },
      { helper: 'defineSeed', file: 'src/seeds.ts', line: 6, reason: expect.stringContaining('dependsOn') },
    ]);
    // A reason names keys and places, never the value of a record: it can be a password.
    expect(JSON.stringify(payload.helperRefusals)).not.toContain('h4unter2');
    // What the field is for: the app does not load.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(loadConfig(join(dir, 'objectstack.config.ts'))).rejects.toThrow();
    warn.mockRestore();
  }, RUN_TIMEOUT);

  it('names the file of a project in a folder with Chinese letters and a parenthesis', async () => {
    const { payload } = await runJson(writeProject({ 'src/seeds.ts': seeds(UNKNOWN_FIELD) }, '项目 (1)'));
    expect(payload.helperRefusals).toEqual([expect.objectContaining({ file: 'src/seeds.ts', line: 4 })]);
  }, RUN_TIMEOUT);

  it('still lists it when --write has written what the chain repaired', async () => {
    const dir = writeProject({ 'src/seeds.ts': seeds(REPAIRED, UNKNOWN_FIELD) });
    const { payload, exitCode } = await runJson(dir, ['--write']);
    expect(payload.write.written).toHaveLength(1);
    expect(exitCode).toBeUndefined();
    expect(payload.helperRefusals).toEqual([expect.objectContaining({ helper: 'defineSeed', file: 'src/seeds.ts', line: 5 })]);
  }, RUN_TIMEOUT);

  it('lists a stack defineStack refuses for a rule of its own', async () => {
    const dir = writeProject({
      'src/seeds.ts': seeds(),
      'objectstack.config.ts': CONFIG.replace('objects: [Plan]', 'objects: [Plan, Plan]'),
    });
    const { payload } = await runJson(dir);
    expect(payload.schemaValid).toBe(true);
    expect(payload.helperRefusals).toEqual([
      { helper: 'defineStack', file: 'objectstack.config.ts', line: 5, reason: expect.stringContaining("'plan'") },
    ]);
  }, RUN_TIMEOUT);

  it('lists it beside a stack that does not fit the schema either', async () => {
    const dir = writeProject({
      'src/seeds.ts': seeds(UNKNOWN_FIELD),
      'objectstack.config.ts': CONFIG.replace('data: seeds,', 'data: seeds,\n  nonsense: 1,'),
    });
    const { payload } = await runJson(dir);
    expect(payload.schemaValid).toBe(false);
    expect(payload.helperRefusals.map((r: any) => r.helper)).toEqual(['defineSeed', 'defineStack']);
  }, RUN_TIMEOUT);

  it('leaves the file out of one it cannot trace', async () => {
    // No trace is kept of the call, as under `Error.stackTraceLimit = 0`.
    const dir = writeProject({
      'src/seeds.ts': `Error.stackTraceLimit = 0;\n${seeds(UNKNOWN_FIELD)}`,
    });
    const limit = Error.stackTraceLimit;
    try {
      const { payload } = await runJson(dir);
      expect(payload.helperRefusals).toEqual([{ helper: 'defineSeed', reason: expect.any(String) }]);
    } finally {
      Error.stackTraceLimit = limit;
    }
  }, RUN_TIMEOUT);
});
