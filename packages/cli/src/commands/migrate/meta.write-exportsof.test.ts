// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` over the wiring `create-objectstack` scaffolds.
 *
 * ## What is pinned
 *
 *  1. The template's own `exportsOf(…)` wiring — `const exportsOf = (barrel)
 *     => Object.values(barrel)` handing each barrel namespace to the stack, in
 *     the untyped 18.x spelling and the typed spelling the template carries
 *     today — is followed to the module files that export each element, and
 *     `--write` writes every mechanical change there (3 of 3 on the scaffold
 *     reproduction), with only those bytes changed.
 *  2. Controls: the same project with literal lists writes the same bytes; a
 *     wrapper that does anything but hand `Object.values` its one parameter
 *     back is still a `helper` the writer does not follow, and says so.
 *  3. A stack composed from factory-built stacks (the HotCRM shape) writes
 *     what it can prove — nothing here — and the write group's first line says
 *     0 of N were written, names what builds the stack, and every site left by
 *     hand names the file and line it is found at.
 *  4. Wording: a dry run never prints "Applied", and a `--write` run never
 *     prints "Applied" above its "Wrote K of N".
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
  root = mkdtempSync(join(tmpdir(), 'os-migrate-meta-exportsof-'));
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

/** The `--write` group's lines: from the first line after the notices that opens it, to the end. */
function writeGroup(stdout: string): string[] {
  const lines = stdout.split('\n').map((l) => l.trim());
  const at = lines.findIndex((l) => /^(Wrote \d+ of \d+|0 of \d+ mechanical change\(s\) written)/.test(l));
  expect(at, stdout).toBeGreaterThan(-1);
  return lines.slice(at);
}

/** The `create-objectstack` 18.x template's helper, verbatim. */
const EXPORTS_OF_18 = 'const exportsOf = (barrel) => Object.values(barrel);';
/** The helper as the template spells it today, typed. */
const EXPORTS_OF_TYPED = 'const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);';

/** The stock blank template's config, cut to the three barrels the reproduction reaches. */
function scaffoldConfig(helper: string, opts: { protocol?: string; imports?: string; lists?: Record<'objects' | 'views' | 'actions', string> } = {}): string {
  const lists = opts.lists ?? { objects: 'exportsOf(objects)', views: 'exportsOf(views)', actions: 'exportsOf(actions)' };
  return `import { defineStack } from '@objectstack/spec';
import * as objects from './src/objects';
import * as views from './src/views';
import * as actions from './src/actions';
${opts.imports ?? ''}
// Every value a barrel exports, as the list a stack key takes.
${helper}

export default defineStack({
  manifest: {
    id: 'com.example.blank',
    namespace: 'blank',
    version: '0.1.0',
    type: 'app',
    name: 'Blank Starter',
    engines: { protocol: '${opts.protocol ?? '^19'}' },
  },
  objects: ${lists.objects},
  views: ${lists.views},
  actions: ${lists.actions},
});
`;
}

/**
 * The scaffold reproduction: one list view naming a bulk action, the action,
 * and a second view and object that carry nothing to convert.
 */
const SCAFFOLD_SOURCES: Record<string, string> = {
  'src/objects/index.ts': `// The objects in this directory.
export {};
export { Company } from './company.object';
export { Contact } from './contact.object';
`,
  'src/objects/company.object.ts': `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Company = ObjectSchema.create({
  name: 'blank_company',
  sharingModel: 'public_read_write',
  label: 'Company',
  fields: {
    name: Field.text({ label: 'Company Name', required: true }),
  },
});
`,
  'src/objects/contact.object.ts': `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Contact = ObjectSchema.create({
  name: 'blank_contact',
  sharingModel: 'public_read_write',
  label: 'Contact',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
  },
});
`,
  'src/views/index.ts': `// The views in this directory.
export {};
export { default as company } from './company.view';
export { default as contact } from './contact.view';
`,
  'src/views/company.view.ts': `import { defineView } from '@objectstack/spec';

const CompanyViews = defineView({
  list: {
    label: 'All Companies',
    type: 'grid',
    data: { provider: 'object', object: 'blank_company' },
    columns: [{ field: 'name' }],
    bulkActions: ['flag_company'],
  },
});

export default CompanyViews;
`,
  'src/views/contact.view.ts': `import { defineView } from '@objectstack/spec';

const ContactViews = defineView({
  list: {
    label: 'All Contacts',
    type: 'grid',
    data: { provider: 'object', object: 'blank_contact' },
    columns: [{ field: 'name' }],
  },
});

export default ContactViews;
`,
  'src/actions/index.ts': `// The actions in this directory.
export {};
export { flagCompany } from './flag-company.action';
`,
  'src/actions/flag-company.action.ts': `import { defineAction } from '@objectstack/spec';

export const flagCompany = defineAction({
  name: 'flag_company',
  label: 'Flag',
  objectName: 'blank_company',
  type: 'url',
  target: 'https://example.com/flag',
});
`,
};

/** The three mechanical changes the reproduction lists. */
const SCAFFOLD_SITES = [
  'actions[0].locations (view-bulk-actions-to-action-selection)',
  'views[0].list.bulkActions (view-bulk-actions-to-action-selection)',
  'views[0].list.bulkActions (view-bulk-actions-to-action-selection)',
];

/** The scaffold's sources after the write: only the two sites changed. */
function scaffoldAfterWrite(): Record<string, string> {
  const p = SCAFFOLD_SOURCES;
  return {
    ...p,
    'src/views/company.view.ts': edit(p['src/views/company.view.ts']!, "    bulkActions: ['flag_company'],\n", ''),
    'src/actions/flag-company.action.ts': edit(
      p['src/actions/flag-company.action.ts']!,
      "  target: 'https://example.com/flag',\n",
      "  target: 'https://example.com/flag',\n  locations: ['selection'],\n",
    ),
  };
}

/** A project's source files (the config aside), by relative path. */
function sourcesOf(snap: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(snap).filter(([k]) => k !== 'objectstack.config.ts'));
}

describe('--write follows the template’s own `exportsOf(…)` wiring to the modules', () => {
  it('the 18.x spelling: writes 3 of 3, only those bytes change, and the re-run is clean', async () => {
    const dir = writeProject({ 'objectstack.config.ts': scaffoldConfig(EXPORTS_OF_18), ...SCAFFOLD_SOURCES });
    const config = readFileSync(join(dir, 'objectstack.config.ts'), 'utf8');
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const out = json(run);
    expect(sites(out.applied)).toEqual(SCAFFOLD_SITES);
    expect(out.write.status).toBe('written');
    expect(sites(out.write.written)).toEqual(SCAFFOLD_SITES);
    expect(out.write.manual).toEqual([]);
    expect(out.write.files).toEqual([
      { file: 'src/actions/flag-company.action.ts', sites: 1 },
      { file: 'src/views/company.view.ts', sites: 2 },
    ]);
    expect(out.write.verification).toEqual({ ok: true, stillApplied: [], vanished: [] });
    // The sites and nothing else; the config — the wrapper and its calls — keeps its bytes.
    expect(snapshot(dir)).toEqual({ 'objectstack.config.ts': config, ...scaffoldAfterWrite() });

    const again = json(await runMeta(dir, ['--json']));
    expect(again.applied).toEqual([]);
    expect(again.schemaValid).toBe(true);
  }, RUN_TIMEOUT);

  it('the typed spelling the template carries today writes the same bytes', async () => {
    const dir = writeProject({ 'objectstack.config.ts': scaffoldConfig(EXPORTS_OF_TYPED), ...SCAFFOLD_SOURCES });
    const out = json(await runMeta(dir, ['--write', '--json']));
    expect(sites(out.write.written)).toEqual(SCAFFOLD_SITES);
    expect(out.write.manual).toEqual([]);
    expect(sourcesOf(snapshot(dir))).toEqual(scaffoldAfterWrite());
  }, RUN_TIMEOUT);

  it('a wrapper declared by `function`, or imported from a sibling module, is followed the same way', async () => {
    const declared = writeProject({
      'objectstack.config.ts': scaffoldConfig('function exportsOf(barrel) {\n  return Object.values(barrel);\n}'),
      ...SCAFFOLD_SOURCES,
    });
    const imported = writeProject({
      'objectstack.config.ts': scaffoldConfig('', { imports: "import { exportsOf } from './src/lib/barrels';\n" }),
      'src/lib/barrels.ts': `${EXPORTS_OF_TYPED.replace('const', 'export const')}\n`,
      ...SCAFFOLD_SOURCES,
    });
    for (const dir of [declared, imported]) {
      const out = json(await runMeta(dir, ['--write', '--json']));
      expect(sites(out.write.written), dir).toEqual(SCAFFOLD_SITES);
      expect(out.write.manual, dir).toEqual([]);
      expect(sourcesOf(snapshot(dir)), dir).toEqual({
        ...scaffoldAfterWrite(),
        ...(dir === imported ? { 'src/lib/barrels.ts': `${EXPORTS_OF_TYPED.replace('const', 'export const')}\n` } : {}),
      });
    }
  }, RUN_TIMEOUT * 2);

  it('control: the same project with literal lists writes the same bytes', async () => {
    const dir = writeProject({
      'objectstack.config.ts': scaffoldConfig('', {
        lists: {
          objects: '[objects.Company, objects.Contact]',
          views: '[views.company, views.contact]',
          actions: '[actions.flagCompany]',
        },
      }),
      ...SCAFFOLD_SOURCES,
    });
    const out = json(await runMeta(dir, ['--write', '--json']));
    expect(sites(out.write.written)).toEqual(SCAFFOLD_SITES);
    expect(sourcesOf(snapshot(dir))).toEqual(scaffoldAfterWrite());
  }, RUN_TIMEOUT);

  it('the 18.x start: the declared range is written beside the three sites', async () => {
    const dir = writeProject({ 'objectstack.config.ts': scaffoldConfig(EXPORTS_OF_18, { protocol: '^18' }), ...SCAFFOLD_SOURCES });
    const out = json(await runMeta(dir, ['--write', '--json']));
    expect(sites(out.write.written)).toEqual(SCAFFOLD_SITES);
    expect(out.write.range).toMatchObject({ status: 'written', file: 'objectstack.config.ts' });
    expect(snapshot(dir)).toEqual({
      'objectstack.config.ts': scaffoldConfig(EXPORTS_OF_18, { protocol: '^19' }),
      ...scaffoldAfterWrite(),
    });
  }, RUN_TIMEOUT);
});

describe('a call that is not a forwarding wrapper stays a `helper`, named and pointed at', () => {
  const NOT_WRAPPERS = [
    'const exportsOf = (barrel) => Object.values(barrel).filter(Boolean);',
    'const exportsOf = (barrel, extra) => Object.values(barrel);',
    'const exportsOf = (barrel = {}) => Object.values(barrel);',
    'let exportsOf = (barrel) => Object.values(barrel);',
    'const exportsOf = (barrel) => Object.entries(barrel).map(([, v]) => v);',
    'function exportsOf(barrel) {\n  const all = Object.values(barrel);\n  return all;\n}',
  ];

  it.each(NOT_WRAPPERS)('`%s` writes nothing and leaves every site, with its file and line', async (helper) => {
    const dir = writeProject({ 'objectstack.config.ts': scaffoldConfig(helper), ...SCAFFOLD_SOURCES });
    const before = snapshot(dir);
    const out = json(await runMeta(dir, ['--write', '--json']));
    expect(out.write.written).toEqual([]);
    expect(sites(out.write.manual)).toEqual(SCAFFOLD_SITES);
    for (const m of out.write.manual) {
      expect(m.kind).toBe('helper');
      expect(m.reason).toContain('`exportsOf(…)`');
    }
    // The `--json` face is what it was: no pointer field rides on a manual site.
    expect(Object.keys(out.write.manual[0]).sort()).toEqual(['conversionId', 'kind', 'path', 'reason']);
    expect(snapshot(dir)).toEqual(before);

    const text = await runMeta(dir, ['--write']);
    const group = writeGroup(text.stdout);
    expect(group[0]).toBe(
      '0 of 3 mechanical change(s) written — your stack is built by `exportsOf(…)`, which --write cannot follow '
      + "to the sources; apply these by hand (each one's file and line, where found, is listed below):",
    );
    const view = SCAFFOLD_SOURCES['src/views/company.view.ts']!;
    const action = SCAFFOLD_SOURCES['src/actions/flag-company.action.ts']!;
    const found = group.filter((l) => l.startsWith('found at '));
    expect(found.map((l) => l.split(' — ')[0])).toEqual([
      `found at src/views/company.view.ts:${lineOf(view, 'bulkActions:')}`,
      `found at src/views/company.view.ts:${lineOf(view, 'bulkActions:')}`,
      `found at src/actions/flag-company.action.ts:${lineOf(action, 'defineAction({')}`,
    ]);
  }, RUN_TIMEOUT);
});

// ── a stack the project's own factories build (the HotCRM shape) ────────────

/**
 * Package stacks built by factory functions and composed with
 * `composeStacks(…, { manifest: 'preserve' })`; the app's views sorted by
 * export name at load. No path leads through syntax to a literal, so nothing
 * is provable — and each site is still named by its file and line.
 */
const COMPOSED_SOURCES: Record<string, string> = {
  'objectstack.config.ts': `import { composeStacks } from '@objectstack/spec';
import { packageStacks } from './objectstack.composition';

export default composeStacks(packageStacks, { manifest: 'preserve' });
`,
  'objectstack.composition.ts': `import { createServiceStack } from './src/service/index';
import { createAppStack } from './src/app/index';
import * as appViews from './src/app/views/index';

const byExportName = <T>(merged: Record<string, T>): T[] =>
  Object.entries(merged)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, value]) => value);

export const serviceStack = createServiceStack({ data: [] });
export const appStack = createAppStack({ views: byExportName({ ...appViews }) });
export const packageStacks = [serviceStack, appStack];
`,
  'src/service/index.ts': `import { defineStack, defineView, defineAction } from '@objectstack/spec';

export const createServiceStack = (collections: { data: unknown[] }) => defineStack({
  manifest: {
    id: 'com.probe.svc',
    name: 'Probe Service',
    namespace: 'probe',
    version: '1.0.0',
    type: 'module',
    dependencies: { 'com.probe.app': '^1.0.0' },
  },
  objects: [{ name: 'probe_case', label: 'Case', fields: { name: { type: 'text', label: 'Name' } } }],
  views: [
    defineView({
      list: {
        label: 'All Cases',
        type: 'grid',
        data: { provider: 'object', object: 'probe_case' },
        columns: [{ field: 'name' }],
        bulkActions: ['close_case'],
      },
    }),
  ],
  actions: [
    defineAction({
      name: 'close_case',
      label: 'Close',
      objectName: 'probe_case',
      type: 'url',
      target: 'https://example.com/close',
    }),
  ],
  data: collections.data,
});
`,
  'src/app/index.ts': `import { defineStack, defineAction } from '@objectstack/spec';

export const createAppStack = (collections: { views: unknown[] }) => defineStack({
  manifest: { id: 'com.probe.app', name: 'Probe App', namespace: 'probe', version: '1.0.0', type: 'app' },
  objects: [{ name: 'probe_room', label: 'Room', fields: { name: { type: 'text', label: 'Name' } } }],
  views: collections.views as never,
  actions: [
    defineAction({
      name: 'book_room',
      label: 'Book',
      objectName: 'probe_room',
      type: 'url',
      target: 'https://example.com/book',
    }),
  ],
});
`,
  'src/app/views/index.ts': `export { RoomViews } from './room.view';
`,
  'src/app/views/room.view.ts': `import { defineView } from '@objectstack/spec';

export const RoomViews = defineView({
  list: {
    label: 'All Rooms',
    type: 'grid',
    data: { provider: 'object', object: 'probe_room' },
    columns: [{ field: 'name' }],
    bulkActions: ['book_room'],
  },
});
`,
};

describe('a stack built by the project’s own factories (the HotCRM shape)', () => {
  it('writes nothing it cannot prove, says so first, and names each site’s file and line', async () => {
    const dir = writeProject(COMPOSED_SOURCES);
    const before = snapshot(dir);
    const out = json(await runMeta(dir, ['--write', '--json']));
    expect(out.applied.length, JSON.stringify(out.applied)).toBeGreaterThanOrEqual(4);
    expect(out.write.written).toEqual([]);
    expect(out.write.files).toEqual([]);
    expect(sites(out.write.manual)).toEqual(sites(out.applied));
    for (const m of out.write.manual) expect(m.kind, m.reason).toBe('helper');
    expect(snapshot(dir)).toEqual(before);

    const text = await runMeta(dir, ['--write']);
    // Every change was left by hand: the run exits 1 for them.
    expect(text.exitCode, text.stdout + text.stderr).toBe(1);
    const group = writeGroup(text.stdout);
    expect(group[0]).toBe(
      `0 of ${out.applied.length} mechanical change(s) written — your stack is built by \`createServiceStack(…)\`, `
      + "which --write cannot follow to the sources; apply these by hand (each one's file and line, where found, is listed below):",
    );

    // Every site left by hand names where it is: the view's `bulkActions`
    // key, or the action literal a `locations` arm goes into (a package body
    // carries an object's actions on the object, hence the path).
    const service = COMPOSED_SOURCES['src/service/index.ts']!;
    const app = COMPOSED_SOURCES['src/app/index.ts']!;
    const room = COMPOSED_SOURCES['src/app/views/room.view.ts']!;
    const expected: Record<string, string> = {
      'packages[0].manifest.views[0].list.bulkActions': `src/service/index.ts:${lineOf(service, 'bulkActions:')}`,
      'packages[0].manifest.objects[0].actions[0].locations': `src/service/index.ts:${lineOf(service, 'defineAction({')}`,
      'packages[1].manifest.views[0].list.bulkActions': `src/app/views/room.view.ts:${lineOf(room, 'bulkActions:')}`,
      'packages[1].manifest.objects[0].actions[0].locations': `src/app/index.ts:${lineOf(app, 'defineAction({')}`,
    };
    const bullets = group.flatMap((l, i) => (l.startsWith('• ') ? [i] : []));
    expect(bullets).toHaveLength(out.applied.length);
    for (const at of bullets) {
      const path = group[at]!.slice(2).split(':')[0]!;
      const next = bullets.find((b) => b > at) ?? group.length;
      const found = group.slice(at + 1, next).find((l) => l.startsWith('found at '));
      expect(found, `${path} names its file and line`).toBeDefined();
      expect(expected[path], `an expected site: ${path}`).toBeDefined();
      expect(found!.split(' — ')[0]).toBe(`found at ${expected[path]}`);
    }
  }, RUN_TIMEOUT * 2);
});

// ── wording ─────────────────────────────────────────────────────────────────

describe('no run prints "Applied" for edits it has not written', () => {
  const APPLIED_RE = /^\s*Applied \d+ mechanical/;

  it('a dry run says it would apply them, and writes nothing', async () => {
    const dir = writeProject({ 'objectstack.config.ts': scaffoldConfig(EXPORTS_OF_18), ...SCAFFOLD_SOURCES });
    const before = snapshot(dir);
    const run = await runMeta(dir, []);
    expect(run.exitCode, run.stderr).toBeUndefined();
    const lines = run.stdout.split('\n');
    expect(lines.filter((l) => APPLIED_RE.test(l))).toEqual([]);
    expect(run.stdout).not.toMatch(/\bApplied\b/);
    expect(lines.map((l) => l.trim())).toContain(
      'Would apply 3 mechanical change(s) (a dry run: no source is written without --write):',
    );
    expect(snapshot(dir)).toEqual(before);
  }, RUN_TIMEOUT);

  it('a --write run that writes none prints no "Applied" above its "0 of N written"', async () => {
    const dir = writeProject(COMPOSED_SOURCES);
    const run = await runMeta(dir, ['--write']);
    const lines = run.stdout.split('\n').map((l) => l.trim());
    expect(run.stdout).not.toMatch(/\bApplied\b/);
    const header = lines.findIndex((l) => /^\d+ mechanical change\(s\) to apply \(what --write wrote is reported below\):$/.test(l));
    const verdict = lines.findIndex((l) => /^0 of \d+ mechanical change\(s\) written — /.test(l));
    expect(header, run.stdout).toBeGreaterThan(-1);
    expect(verdict).toBeGreaterThan(header);
  }, RUN_TIMEOUT);

  it('a --write run that writes them all prints no "Applied" either', async () => {
    const dir = writeProject({ 'objectstack.config.ts': scaffoldConfig(EXPORTS_OF_18), ...SCAFFOLD_SOURCES });
    const run = await runMeta(dir, ['--write']);
    expect(run.stdout).not.toMatch(/\bApplied\b/);
    expect(writeGroup(run.stdout)[0]).toBe('Wrote 3 of 3 mechanical change(s) into 2 file(s):');
  }, RUN_TIMEOUT);
});
