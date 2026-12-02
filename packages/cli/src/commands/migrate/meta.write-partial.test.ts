// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` keeps what stands on its own when part of the write
 * cannot be made — the 18.x showcase shape.
 *
 * ## What is pinned
 *
 *  1. A literal view whose `bulkActions` names an action built by a helper:
 *     the view's removal and the `selection` additions it pairs with are one
 *     change, so none of it is written, and the run names that pair (the view,
 *     the actions by name, the files). Every edit that does not depend on it —
 *     the action-location renames, another view's pair whose sites are all
 *     literals, the declared protocol range — is written and stays written.
 *  2. The write group's first line says it is partial ("Wrote N of M …; K left
 *     because …"), the run exits 1 for what it left, and a second run finds
 *     only the pair left.
 *  3. `--json`: the payload keeps every field it had, and adds `pairs`.
 *  4. Control: the same project with the helper-built action written as a
 *     literal writes every change, holds no pair and exits 0.
 *  5. The re-check over the written sources puts back only the units it
 *     disagrees with: the rest is written again and stays.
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
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import MigrateMeta from './meta.js';
import type { AuthoredSourceWritePlan } from '../../utils/authored-source-codemod.js';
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

/** A seam between planning and writing: the command runs the real planner, and a case may act on a plan. */
const hooks = vi.hoisted(() => ({ afterPlan: undefined as undefined | ((plan: AuthoredSourceWritePlan) => void) }));
vi.mock('../../utils/authored-source-codemod.js', async (importActual) => {
  const actual = await importActual<typeof import('../../utils/authored-source-codemod.js')>();
  return {
    ...actual,
    planAuthoredSourceWrite: async (input: Parameters<typeof actual.planAuthoredSourceWrite>[0]) => {
      const plan = await actual.planAuthoredSourceWrite(input);
      hooks.afterPlan?.(plan);
      return plan;
    },
  };
});

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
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

/** Every file under a project (node_modules excluded), relative path → bytes. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === 'node_modules') continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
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
    await MigrateMeta.run([join(dir, 'objectstack.config.ts'), '--from', '18', ...flags], { root: CLI_ROOT });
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

const sites = (list: Array<{ conversionId: string; path: string }>) =>
  list.map((a) => `${a.path} (${a.conversionId})`).sort();

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-migrate-meta-partial-'));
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

/** `text` with `from` replaced by `to` — and `from` must occur exactly once, so an edit can never be a no-op. */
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

/** The `--write` group's lines: from its first line to the end. */
function writeGroup(stdout: string): string[] {
  const lines = stdout.split('\n').map((l) => l.trim());
  const at = lines.findIndex((l) => /^(Wrote \d+ of \d+|0 of \d+ mechanical change\(s\) written)/.test(l));
  expect(at, stdout).toBeGreaterThan(-1);
  return lines.slice(at);
}

/** The helper-built action, as the showcase builds some of its actions. */
const HELPER_ACTION = "  makeAction('archive_task', 'Archive', 'task'),\n";
/** The same action written as a literal (the control). */
const LITERAL_ACTION = "  { name: 'archive_task', label: 'Archive', objectName: 'task', type: 'url', target: 'https://example.com/archive_task' },\n";

/**
 * The showcase shape, cut down: a config of literals over two modules; a view
 * of `task` naming a literal action and a helper-built one; a view of `order`
 * naming a literal action only; two actions placed at 18's page-part
 * locations; a declared protocol range of 18.
 */
const SOURCES: Record<string, string> = {
  'objectstack.config.ts': `import { defineStack } from '@objectstack/spec';
import { views } from './src/views';
import { actions } from './src/actions';

export default defineStack({
  manifest: {
    id: 'com.example.partial',
    namespace: 'partial',
    version: '0.1.0',
    type: 'app',
    name: 'Partial Write',
    engines: { protocol: '^18' },
  },
  objects: [
    { name: 'task', label: 'Task', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } } },
  ],
  views,
  actions,
});
`,
  'src/views.ts': `// The list views; each names the actions of its selection bar.
export const views = [
  {
    list: {
      label: 'All Tasks',
      type: 'grid',
      data: { provider: 'object', object: 'task' },
      columns: [{ field: 'name' }],
      bulkActions: ['approve_task', 'archive_task'],
    },
  },
  {
    list: {
      label: 'All Orders',
      type: 'grid',
      data: { provider: 'object', object: 'order' },
      columns: [{ field: 'name' }],
      bulkActions: ['ship_order'],
    },
  },
];
`,
  'src/actions.ts': `// Most actions are literals; some are built by a helper of the project's own.
function makeAction(name: string, label: string, objectName: string) {
  return { name, label, objectName, type: 'url', target: \`https://example.com/\${name}\` };
}

export const actions = [
  { name: 'approve_task', label: 'Approve', objectName: 'task', type: 'url', target: 'https://example.com/approve_task' },
${HELPER_ACTION}  { name: 'ship_order', label: 'Ship', objectName: 'order', type: 'url', target: 'https://example.com/ship_order' },
  { name: 'open_task', label: 'Open', objectName: 'task', type: 'url', target: 'https://example.com/open_task', locations: ['list_toolbar'] },
  { name: 'print_order', label: 'Print', objectName: 'order', type: 'url', target: 'https://example.com/print_order', locations: ['record_header'] },
];
`,
};

const BULK = 'view-bulk-actions-to-action-selection';
const RENAME = 'action-locations-acted-on';

/** The task view's pair: its removal (and the notice beside it) and the two additions it pairs with. */
const TASK_PAIR = [
  `views[0].list.bulkActions (${BULK})`,
  `views[0].list.bulkActions (${BULK})`,
  `actions[0].locations (${BULK})`,
  `actions[1].locations (${BULK})`,
].sort();

/** Everything else the chain applies: the order view's pair and the two renames. */
const INDEPENDENT = [
  `views[1].list.bulkActions (${BULK})`,
  `views[1].list.bulkActions (${BULK})`,
  `actions[2].locations (${BULK})`,
  `actions[3].locations (${RENAME})`,
  `actions[4].locations (${RENAME})`,
].sort();

/** The sources after the write: the independent edits and the range, nothing of the task view's pair. */
function afterPartialWrite(): Record<string, string> {
  const s = SOURCES;
  return {
    'objectstack.config.ts': edit(s['objectstack.config.ts']!, "protocol: '^18'", "protocol: '^19'"),
    'src/views.ts': edit(s['src/views.ts']!, "      bulkActions: ['ship_order'],\n", ''),
    'src/actions.ts': edit(
      edit(
        edit(
          s['src/actions.ts']!,
          "target: 'https://example.com/ship_order' }",
          "target: 'https://example.com/ship_order', locations: ['selection'] }",
        ),
        "locations: ['list_toolbar']",
        "locations: ['list']",
      ),
      "locations: ['record_header']",
      "locations: ['record_page']",
    ),
  };
}

describe('a pair one of whose sites cannot be written is left whole; everything else is written', () => {
  it('writes the independent edits and the range, leaves the task view’s pair whole, and exits 1', async () => {
    const dir = writeProject(SOURCES);
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stderr).toBe(1);
    const out = json(run);
    expect(sites(out.applied)).toEqual([...TASK_PAIR, ...INDEPENDENT].sort());

    expect(out.write.status).toBe('written');
    expect(sites(out.write.written)).toEqual(INDEPENDENT);
    expect(sites(out.write.manual)).toEqual(TASK_PAIR);
    expect(out.write.range).toMatchObject({ status: 'written', from: '^18', to: '^19', file: 'objectstack.config.ts' });
    expect(out.write.verification).toEqual({ ok: true, stillApplied: [], vanished: [] });
    expect(snapshot(dir)).toEqual(afterPartialWrite());

    // The helper-built site holds the pair; the pair's literal sites are left with it.
    const kinds = Object.fromEntries(out.write.manual.map((m: any) => [m.path, m.kind]));
    expect(kinds).toEqual({
      'views[0].list.bulkActions': 'entangled',
      'actions[0].locations': 'entangled',
      'actions[1].locations': 'helper',
    });

    // Every field the payload had is still there; `pairs` is added.
    expect(Object.keys(out.write).sort()).toEqual(
      ['files', 'manual', 'pairs', 'range', 'status', 'unexplained', 'verification', 'written'],
    );
    expect(Object.keys(out.write.manual[0]).sort()).toEqual(['conversionId', 'kind', 'path', 'reason']);
    expect(out.write.pairs).toHaveLength(1);
    const pair = out.write.pairs[0];
    expect(sites(pair.sites)).toEqual(TASK_PAIR);
    expect(pair.files).toEqual(['src/actions.ts', 'src/views.ts']);
    const views = SOURCES['src/views.ts']!;
    const actions = SOURCES['src/actions.ts']!;
    expect(pair.sites.find((s: any) => s.path === 'views[0].list.bulkActions'))
      .toMatchObject({ file: 'src/views.ts', line: lineOf(views, "bulkActions: ['approve_task'") });
    expect(pair.sites.find((s: any) => s.path === 'actions[0].locations'))
      .toMatchObject({ file: 'src/actions.ts', line: lineOf(actions, "name: 'approve_task'") });
    expect(pair.sites.find((s: any) => s.path === 'actions[1].locations')).toMatchObject({ kind: 'helper' });

    // A second run finds the pair, and only the pair, still to do.
    const again = json(await runMeta(dir, ['--json']));
    expect(sites(again.applied)).toEqual(TASK_PAIR);
  }, RUN_TIMEOUT);

  it('says it is partial on the write group’s first line, and names the pair: view, actions, files', async () => {
    const dir = writeProject(SOURCES);
    const run = await runMeta(dir, ['--write']);
    expect(run.exitCode, run.stderr).toBe(1);
    const group = writeGroup(run.stdout);
    expect(group[0]).toBe(
      'Wrote 5 of 9 mechanical change(s) into 2 file(s); 4 left because 4 belong to 1 pair(s) of sites written '
      + 'together or not at all, a site of which cannot be written (listed below):',
    );
    expect(run.stdout).not.toMatch(/restored to its previous bytes/);

    const at = group.findIndex((l) => l.startsWith('1 pair(s) left whole'));
    expect(at, group.join('\n')).toBeGreaterThan(0);
    const views = SOURCES['src/views.ts']!;
    const actions = SOURCES['src/actions.ts']!;
    expect(group.slice(at + 1, at + 5)).toEqual([
      `• views[0].list.bulkActions (${BULK}) → src/views.ts:${lineOf(views, "bulkActions: ['approve_task'")}`,
      `actions[0].locations (where actions[0] is \`approve_task\`) (${BULK}) → src/actions.ts:${lineOf(actions, "name: 'approve_task'")}`,
      `actions[1].locations (where actions[1] is \`archive_task\`) (${BULK}) → not written [helper]: `
      + 'the value is built by `makeAction(…)`, not written as a literal',
      'files: src/actions.ts, src/views.ts',
    ]);
    expect(run.stdout).toContain('Re-ran the chain over the written sources: only the 4 change(s) left above remain.');
  }, RUN_TIMEOUT);

  it('control: with the action written as a literal, every change is written, no pair is held, and it exits 0', async () => {
    const literal = { ...SOURCES, 'src/actions.ts': edit(SOURCES['src/actions.ts']!, HELPER_ACTION, LITERAL_ACTION) };
    const dir = writeProject(literal);
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stderr).toBeUndefined();
    const out = json(run);
    expect(sites(out.write.written)).toEqual([...TASK_PAIR, ...INDEPENDENT].sort());
    expect(out.write.manual).toEqual([]);
    expect(out.write).not.toHaveProperty('pairs');
    expect(json(await runMeta(dir, ['--json'])).applied).toEqual([]);
  }, RUN_TIMEOUT);
});

describe('the re-check over the written sources puts back only what it disagrees with', () => {
  it('a unit whose bytes did not land is put back; the rest is written again and stays', async () => {
    const dir = writeProject(SOURCES);
    // The first plan's `src/actions.ts` lands with its old bytes, so the re-run
    // still converts the two renames there; the plans after it are left alone.
    let plans = 0;
    hooks.afterPlan = (plan) => {
      plans++;
      if (plans > 1) return;
      const rewrite = plan.rewrites.find((r) => r.file === 'src/actions.ts')!;
      rewrite.after = rewrite.before;
    };
    let run: Run;
    try {
      run = await runMeta(dir, ['--write', '--json']);
    } finally {
      hooks.afterPlan = undefined;
    }
    expect(run.exitCode, run.stderr).toBe(1);
    expect(plans).toBe(2);
    const out = json(run);
    expect(out.write.status).toBe('written');
    const unverified = out.write.manual.filter((m: any) => m.kind === 'unverified');
    expect(sites(unverified)).toEqual([`actions[3].locations (${RENAME})`, `actions[4].locations (${RENAME})`]);
    expect(out.write.range).toMatchObject({ status: 'written' });
    expect(out.write.verification).toEqual({ ok: true, stillApplied: [], vanished: [] });
    // Written: everything but the task view's pair and the two renames put back.
    const expected = afterPartialWrite();
    expected['src/actions.ts'] = edit(
      SOURCES['src/actions.ts']!,
      "target: 'https://example.com/ship_order' }",
      "target: 'https://example.com/ship_order', locations: ['selection'] }",
    );
    expect(snapshot(dir)).toEqual(expected);
  }, RUN_TIMEOUT);
});
