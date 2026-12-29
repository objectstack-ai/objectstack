// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta` over seeds written with `defineSeed(object, dataset)`.
 *
 * The authored-source load hands a refused `define*` call on as its author
 * wrote it, so the migration chain can convert it. It handed on the FIRST
 * argument, which for `defineSeed` is the object: the dataset was lost, and
 * the command said nothing about a seed the current schema refuses.
 *
 * ## What is pinned
 *
 *  1. The command, on a project on disk with one refused `defineSeed` dataset,
 *     one healthy one and one plain seed literal: the dry run lists the refused
 *     values at their paths, `--write` edits the two literals and nothing else,
 *     and a second run finds nothing.
 *  2. The refused dataset reaches the chain as the real helper would have built
 *     it: the object's name and the defaults on it, the rest as written.
 *  3. A dataset `--write` cannot place an edit in is listed with its reason,
 *     and its file keeps its bytes.
 *  4. The verdict is not a plain "schema-valid" while `defineSeed` or
 *     `defineStack` still refuses what the chain made, and is one when the
 *     chain repaired the definition.
 *  5. Every `define*` helper that takes more than one argument has its document
 *     argument on record, so a new one cannot bring the defect back unseen.
 *
 * In-process over the real command (`MigrateMeta.run`), against temp projects
 * that link the real `@objectstack/spec`: no process is spawned and no kernel
 * is booted, so this file sits in the `unit` tier.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import ts from 'typescript';
import MigrateMeta from '../src/commands/migrate/meta.js';
import { loadConfig } from '../src/utils/config.js';
import { DOCUMENT_ARGUMENT } from '../src/utils/authored-source-seed-helper.js';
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
const RUN_TIMEOUT = 120_000;

/** `packages/cli` depends on `@objectstack/spec`; resolved as a package, not a source path. */
const requireFromCli = createRequire(import.meta.url);
const SPEC_PACKAGE_ROOT = dirname(requireFromCli.resolve('@objectstack/spec/package.json'));

let root: string;
let specLink: string;
let caseSeq = 0;

/** Write a fresh project (relative path → text) under the temp root; returns its directory. */
function writeProject(files: Record<string, string>): string {
  const dir = join(root, `case-${++caseSeq}`);
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

/** Every file under a project, relative path → bytes. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

/** `text` with `from` replaced by `to`; `from` must occur exactly once, so an edit can never be a no-op. */
function edit(text: string, from: string, to: string): string {
  const parts = text.split(from);
  expect(parts.length, `expected exactly one occurrence of ${JSON.stringify(from)}`).toBe(2);
  return parts.join(to);
}

/** The 1-based line of the one line of `text` that contains `needle`. */
function lineOf(text: string, needle: string): number {
  const hits = text.split('\n').flatMap((l, i) => (l.includes(needle) ? [i + 1] : []));
  expect(hits, `expected exactly one line containing ${JSON.stringify(needle)}`).toHaveLength(1);
  return hits[0]!;
}

interface Run {
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}

/** Run the real command in-process, capturing both streams and any exit. */
async function runMeta(dir: string, flags: string[]): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const priorExitCode = process.exitCode;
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
    await MigrateMeta.run([join(dir, 'objectstack.config.ts'), '--from', '18.1', ...flags], { root: CLI_ROOT });
  } catch (e: any) {
    if (typeof e?.oclif?.exit !== 'number') throw e;
    exitCode = e.oclif.exit;
  } finally {
    write.mockRestore();
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
    if (exitCode === undefined && typeof process.exitCode === 'number' && process.exitCode !== 0) {
      exitCode = process.exitCode;
    }
    process.exitCode = priorExitCode;
  }
  return {
    stdout: stripVTControlCharacters(out.join('\n')),
    stderr: stripVTControlCharacters(err.join('\n')),
    exitCode,
  };
}

function json(run: Run): any {
  return JSON.parse(run.stdout);
}

const paths = (list: Array<{ path: string }>) => list.map((a) => a.path).sort();

/** The config's `data` as the migration chain starts from it, without the shim's notices on the test output. */
async function authoredData(dir: string): Promise<any[]> {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return (await loadConfig(join(dir, 'objectstack.config.ts'), { authoredSource: true })).config.data;
  } finally {
    warn.mockRestore();
  }
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-migrate-meta-define-seed-'));
  mkdirSync(join(root, 'node_modules', '@objectstack'), { recursive: true });
  specLink = join(root, 'node_modules', '@objectstack', 'spec');
  symlinkSync(SPEC_PACKAGE_ROOT, specLink, 'dir');
});

afterAll(() => {
  // Unlinked BEFORE the recursive remove, and named explicitly: this symlink
  // points at the real `packages/spec`, and a cleanup must never follow it.
  try { unlinkSync(specLink); } catch { /* already gone */ }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});

const CONFIG = `import { defineStack } from '@objectstack/spec';
import { Plan } from './src/objects/plan.object';
import { seeds } from './src/data';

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
  fields: { name: { type: 'text', label: 'Name' }, seats: { type: 'number', label: 'Seats' } },
});
`;

/** One refused dataset, one healthy one and one plain literal, with text around them that must stay. */
const SEEDS = `import { defineSeed } from '@objectstack/spec/data';
import { Plan } from '../objects/plan.object';

// The plans a Chinese install starts with.
const chinesePlans = defineSeed(Plan, {
  locale: ['zh_CN', 'zh-TW'], // mainland and Taiwan
  records: [
    { name: '基础版', seats: 5 },   // the free plan
    { name: '专业版', seats: 50 },
  ],
});

/* Everyone else. */
const plans = defineSeed(Plan, { externalId: 'name', locale: ['en'], fallback: true, records: [{ name: 'Free', seats: 5 }] });

export const seeds = [
  chinesePlans,
  plans,
  { object: 'plan', locale: ['ja_JP'], records: [{ name: 'フリー', seats: 5 }] },
];
`;

const PROJECT: Record<string, string> = {
  'objectstack.config.ts': CONFIG,
  'src/objects/plan.object.ts': PLAN,
  'src/data/index.ts': SEEDS,
};

describe('os migrate meta over a dataset written with defineSeed', () => {
  it('lists the refused dataset at its path, and writes nothing in a dry run', async () => {
    const dir = writeProject(PROJECT);
    // The premise: the app does not load today.
    await expect(loadConfig(join(dir, 'objectstack.config.ts'))).rejects.toThrow(/BCP-47/);

    const run = await runMeta(dir, ['--json']);
    expect(run.exitCode, run.stderr).toBeUndefined();
    const payload = json(run);
    expect(paths(payload.applied)).toEqual(['data[0].locale[0]', 'data[2].locale[0]']);
    expect(payload.applied[0]).toMatchObject({ from: '"zh_CN"', to: '"zh-CN"' });
    expect(payload.schemaValid).toBe(true);
    expect(run.stderr).toContain('[authored-source] defineSeed(): the current schema refuses this artifact');
    expect(snapshot(dir)).toEqual(PROJECT);
  }, RUN_TIMEOUT);

  it('writes the edit into the author\'s dataset, keeps every other byte, and has nothing left to do', async () => {
    const dir = writeProject(PROJECT);
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stderr).toBeUndefined();
    const { write } = json(run);
    expect(write.manual).toEqual([]);
    expect(write.written.map((w: any) => [w.path, w.file, w.line])).toEqual([
      ['data[0].locale[0]', 'src/data/index.ts', lineOf(SEEDS, 'zh_CN')],
      ['data[2].locale[0]', 'src/data/index.ts', lineOf(SEEDS, 'ja_JP')],
    ]);
    // Two tags changed. No object name and no default was written into the source.
    const after = { ...PROJECT, 'src/data/index.ts': edit(edit(SEEDS, 'zh_CN', 'zh-CN'), 'ja_JP', 'ja-JP') };
    expect(snapshot(dir)).toEqual(after);

    const again = await runMeta(dir, ['--write', '--json']);
    expect(again.exitCode, again.stderr).toBeUndefined();
    expect(json(again).applied).toEqual([]);
    expect(json(again).schemaValid).toBe(true);
    expect(again.stderr).not.toContain('[authored-source]');
    expect(snapshot(dir)).toEqual(after);
    // And the app loads.
    expect((await loadConfig(join(dir, 'objectstack.config.ts'))).config.data).toHaveLength(3);
  }, RUN_TIMEOUT);

  it('hands the chain what the real helper would have built, and an accepted dataset as it was', async () => {
    const refused = await authoredData(writeProject(PROJECT));
    // The same source with the tag spelled right: the real helper accepts it.
    const fixed = await authoredData(writeProject({ ...PROJECT, 'src/data/index.ts': edit(SEEDS, 'zh_CN', 'zh-CN') }));

    expect(refused[0]).toMatchObject({ object: 'plan', externalId: 'name', mode: 'ignore' });
    expect({ ...refused[0], locale: ['zh-CN', 'zh-TW'] }).toEqual(fixed[0]);
    expect(refused[0].locale).toEqual(['zh_CN', 'zh-TW']);
    // The healthy dataset and the literal are the same in both.
    expect(refused.slice(1)).toEqual(fixed.slice(1));
  }, RUN_TIMEOUT);

  it('keeps what the author wrote over a default, and a dataset refused for another reason', async () => {
    const dir = writeProject({
      ...PROJECT,
      'src/data/index.ts': `import { defineSeed } from '@objectstack/spec/data';
import { Plan } from '../objects/plan.object';

export const seeds = [
  defineSeed(Plan, { externalId: 'seats', mode: 'upsert', env: ['dev'], locale: ['zh_CN'], records: [{ seats: 1 }] }),
  // Not a field of the object: the helper refuses it, and no conversion repairs it.
  defineSeed(Plan, { records: [{ name: 'Free', colour: 'red' }] } as any),
];
`,
    });
    const [chosen, unknownField] = await authoredData(dir);
    expect(chosen).toEqual({
      object: 'plan', externalId: 'seats', mode: 'upsert', env: ['dev'], locale: ['zh_CN'], records: [{ seats: 1 }],
    });
    expect(unknownField).toMatchObject({ object: 'plan', records: [{ name: 'Free', colour: 'red' }] });
  }, RUN_TIMEOUT);
});

/** A seeds module whose one dataset is `expr`, after `lines`. */
const seedsModule = (expr: string, lines = '', named = 'defineSeed') => `import { ${named} } from '@objectstack/spec/data';
import { Plan } from '../objects/plan.object';

const records = [{ name: 'Free', seats: 5 }];
${lines}
export const seeds = [${expr}];
`;

describe('os migrate meta --write on the forms a defineSeed dataset is written in', () => {
  it.each([
    ['under an import alias', seedsModule("seed(Plan, { locale: ['zh_CN'], records })", '', 'defineSeed as seed')],
    ['with a dataset in a constant of its own', seedsModule('defineSeed(Plan, planSeed)', "const planSeed = { locale: ['zh_CN'], records };\n")],
    ['with a spread ahead of the key', seedsModule("defineSeed(Plan, { ...base, locale: ['zh_CN'] })", 'const base = { records };\n')],
    ['with an object written in the call', seedsModule(
      "defineSeed({ name: 'plan', fields: { name: { type: 'text' }, seats: { type: 'number' } } }, { locale: ['zh_CN'], records })")],
  ])('writes it %s', async (_form, seeds) => {
    const dir = writeProject({ ...PROJECT, 'src/data/index.ts': seeds });
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stdout).toBeUndefined();
    expect(json(run).write.manual).toEqual([]);
    expect(snapshot(dir)).toEqual({ ...PROJECT, 'src/data/index.ts': edit(seeds, 'zh_CN', 'zh-CN') });
  }, RUN_TIMEOUT);

  it.each([
    ['a spread that supplies the key', 'spread', seedsModule('defineSeed(Plan, { ...scope, records })', "const scope = { locale: ['zh_CN'] };\n")],
    ['a spread after the key', 'spread', seedsModule("defineSeed(Plan, { locale: ['zh_CN'], ...base })", 'const base = { records };\n')],
    ['a variable something else reads', 'shared', seedsModule(
      'defineSeed(Plan, { locale: scope, records })', "const scope = ['zh_CN'];\nexport const market = scope;\n")],
    ['a variable that can be reassigned', 'computed', seedsModule('defineSeed(Plan, planSeed)', "let planSeed = { locale: ['zh_CN'], records };\n")],
    ['a computed value', 'computed', seedsModule('defineSeed(Plan, { locale: [`${lang}_CN`], records })', "const lang = 'zh';\n")],
    ['arguments spread into the call', 'helper', seedsModule('defineSeed(...pair)', "const pair = [Plan, { locale: ['zh_CN'], records }] as const;\n")],
    ['a helper of the project', 'helper', seedsModule(
      "seedPlan(['zh_CN'])", 'const seedPlan = (locale: string[]) => defineSeed(Plan, { locale, records });\n')],
  ])('says why it leaves %s, and leaves the file', async (_form, kind, seeds) => {
    const project = { ...PROJECT, 'src/data/index.ts': seeds };
    const dir = writeProject(project);
    const run = await runMeta(dir, ['--write', '--json']);
    // A change left by hand is a failed run.
    expect(run.exitCode).toBe(1);
    const { write } = json(run);
    expect(write.written).toEqual([]);
    expect(write.manual).toHaveLength(1);
    expect(write.manual[0]).toMatchObject({ path: 'data[0].locale[0]', kind });
    expect(write.manual[0].reason).toEqual(expect.any(String));
    expect(snapshot(dir)).toEqual(project);
  }, RUN_TIMEOUT);

  it.each([
    ['', 'defineSeed', 'defineSeed'],
    [', under an import alias', 'defineSeed as seed', 'seed'],
  ])('points at the dataset, not at the object, where it can only name the place%s', async (_form, named, call) => {
    // Two datasets with the same content, so neither is found by itself: the
    // package around them is, and its path is followed into the first call.
    const config = `import { defineStack } from '@objectstack/spec';
import { ${named} } from '@objectstack/spec/data';

const listOf = (body: any) => [body];

export default defineStack({
  packages: listOf({
    manifest: {
      id: 'com.example.kit', name: 'Kit', version: '1.0.0', type: 'app',
      data: [
        ${call}({ name: 'plan', fields: { name: { type: 'text' } } }, {
          locale: ['zh_CN'], // the first
          records: [{ name: 'Free' }],
        }),
        ${call}({ name: 'tier', fields: { name: { type: 'text' } } }, {
          locale: ['zh_CN'], // the second
          records: [{ name: 'Free' }],
        }),
      ],
    },
  }),
} as any);
`;
    const dir = writeProject({ 'objectstack.config.ts': config });
    const run = await runMeta(dir, ['--write']);
    expect(run.exitCode, run.stderr).toBe(1);
    expect(run.stdout).toContain(`objectstack.config.ts:${lineOf(config, '// the first')} `);
    expect(run.stdout).toContain(`objectstack.config.ts:${lineOf(config, '// the second')} `);
    expect(snapshot(dir)).toEqual({ 'objectstack.config.ts': config });
  }, RUN_TIMEOUT);
});

describe('the verdict over a definition a define* helper refused', () => {
  /** The verdict: the first line of the report after its `Chain:` line. */
  function verdict(run: Run): string {
    const lines = run.stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '');
    return lines[lines.findIndex((l) => l.includes('Chain:')) + 1]!;
  }

  it('is clean when the chain repaired the dataset', async () => {
    const run = await runMeta(writeProject(PROJECT), []);
    expect(run.stderr).toContain('[authored-source] defineSeed()');
    expect(run.stderr).toContain('[authored-source] defineStack()');
    expect(verdict(run)).toMatch(/^✓ Migrated stack is schema-valid \(/);
  }, RUN_TIMEOUT);

  it.each([
    // The stack schema holds none of these rules.
    ['a dataset with a key the object has no field for', 1, "defineSeed(Plan, { records: [{ name: 'Free', colour: 'red' }] } as any)"],
    ['a dataset that depends on itself', 1, "defineSeed(Plan, { dependsOn: ['plan'], records })"],
    ['two of them, beside one the chain repaired', 2, `defineSeed(Plan, { locale: ['zh_CN'], records }),
  defineSeed(Plan, { locale: ['zh_CN'], records: [{ colour: 'red' }] } as any),
  defineSeed(Plan, { dependsOn: ['plan'], records })`],
  ])('counts %s, and names os validate', async (_what, count, seeds) => {
    const dir = writeProject({ ...PROJECT, 'src/data/index.ts': seedsModule(seeds) });
    expect(json(await runMeta(dir, ['--json'])).schemaValid).toBe(true);
    const line = verdict(await runMeta(dir, []));
    expect(line).toMatch(/^⚠ /);
    expect(line).toContain(` ${count} definition`);
    expect(line).toContain('`os validate`');
    // Writing what the chain repaired does not make the app load.
    await runMeta(dir, ['--write']);
    await expect(loadConfig(join(dir, 'objectstack.config.ts'))).rejects.toThrow();
  }, RUN_TIMEOUT);

  it('counts a stack defineStack still refuses for a rule of its own', async () => {
    // Two objects under one name; the seed beside them the chain repairs.
    const dir = writeProject({ ...PROJECT, 'objectstack.config.ts': edit(CONFIG, 'objects: [Plan]', 'objects: [Plan, Plan]') });
    expect(json(await runMeta(dir, ['--json'])).schemaValid).toBe(true);
    const line = verdict(await runMeta(dir, []));
    expect(line).toMatch(/^⚠ /);
    expect(line).toContain(' 1 definition');
  }, RUN_TIMEOUT);

  it.each([
    ['its name in place of the object', "defineSeed('plan' as any, { locale: ['zh_CN'], records })"],
    ['nothing, as a misspelt import gives', "defineSeed(objects.plan as any, { locale: ['zh_CN'], records })"],
  ])('stays red for a seed handed %s', async (_what, seeds) => {
    const dir = writeProject({ ...PROJECT, 'src/data/index.ts': seedsModule(seeds, 'const objects: any = {};\n') });
    expect(json(await runMeta(dir, ['--json'])).schemaValid).toBe(false);
    const run = await runMeta(dir, []);
    expect(verdict(run)).toMatch(/^⚠ .*1 refusal left/);
    expect(run.stdout).toContain('data.0.object');
  }, RUN_TIMEOUT);
});

describe('which argument of a define* helper is the author\'s document', () => {
  /** How many parameters a function declares, optional, defaulted and rest ones included. */
  function parameterCount(fn: (...args: unknown[]) => unknown): number {
    const sf = ts.createSourceFile('helper.js', `(${fn.toString()});`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    let found: ts.SignatureDeclaration | undefined;
    const visit = (node: ts.Node): void => {
      if (found) return;
      if (ts.isFunctionLike(node)) found = node as ts.SignatureDeclaration;
      else node.forEachChild(visit);
    };
    visit(sf);
    if (!found) throw new Error(`no function in ${fn.toString().slice(0, 80)}`);
    return found.parameters.length;
  }

  it('is on record for every helper of @objectstack/spec that takes more than one', async () => {
    const spec = requireFromCli('@objectstack/spec/package.json') as { exports: Record<string, unknown> };
    const counts = new Map<string, number>();
    for (const key of Object.keys(spec.exports).filter((k) => !k.endsWith('.json'))) {
      const specifier = key === '.' ? '@objectstack/spec' : `@objectstack/spec/${key.slice(2)}`;
      const ns = (await import(pathToFileURL(requireFromCli.resolve(specifier)).href)) as Record<string, unknown>;
      for (const [name, value] of Object.entries(ns)) {
        if (!/^define[A-Z]/.test(name) || typeof value !== 'function') continue;
        counts.set(name, Math.max(counts.get(name) ?? 0, parameterCount(value as (...args: unknown[]) => unknown)));
      }
    }
    // The enumeration read the helpers, and tells one parameter from two.
    expect(counts.get('defineView')).toBe(1);
    expect(counts.get('defineSeed')).toBe(2);

    const many = [...counts].filter(([, count]) => count !== 1).map(([name]) => name).sort();
    expect(many, 'a define* helper takes more than its document: say which argument that is in DOCUMENT_ARGUMENT '
      + '(src/utils/authored-source-seed-helper.ts), or `os migrate meta` reads the wrong one').toEqual([...DOCUMENT_ARGUMENT.keys()].sort());
  }, RUN_TIMEOUT);
});
