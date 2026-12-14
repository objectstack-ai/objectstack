// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN — `os generate` writes into a Starter project in the Starter's own shape
 * (maintainer ruling 7690621767, Q1=A+).
 *
 * ## What was measured before the change
 *
 * On `create-objectstack@19.0.0`, a Starter project, then `os g object ticket`
 * and `os g view ticket`:
 *
 *     src/objects/index.ts   export { Company } from './company.object.js';
 *                            export { ticket } from './ticket.object';          <- generated
 *     src/views/index.ts     export { CompanyViews } from './company.view.js';
 *                            export { default as ticket } from './ticket.view'; <- generated
 *
 * The `.js` half landed first. This file pins the other half for every
 * generator: the line each one appends has the shape of its neighbours, and
 * the file it names exports that binding, by name and by nothing else.
 *
 * ## The project, and the command
 *
 * The project is a real Starter: the on-ramp's own `bin/` entry, the default
 * template, in a directory under this package's `node_modules`, so its config
 * resolves the workspace packages without an install. Every generator then runs
 * as `os generate` itself, in process (`Generate.run`), in that directory —
 * the command's own write path, its own barrel append and its own reach check,
 * not a restatement of them. A refusal would call `process.exit`, which is
 * stubbed to throw so it reads as a failure here instead of ending the worker.
 *
 * The roster is `GENERATOR_SCAFFOLD_TARGETS`: a generator added later has no
 * row in `RUNS` and fails the roster case until it is given one.
 *
 * `app` is the one exception to "into the Starter as it ships": the Starter's
 * manifest type is `app`, which holds one app, and it ships `StarterApp`, so
 * `os g app` is refused there by design. Its row first removes the Starter's
 * app and its barrel line, the way an author replacing it would.
 *
 * ## The neighbours' pattern is measured, not assumed
 *
 * `NEIGHBOUR` is asserted against every re-export line the Starter ships in
 * the barrels a generator appends to, before any generator runs (with a count floor, so a Starter that shipped
 * none would not pass by vacuity), and the generated lines are then held to
 * the same pattern.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import Generate, { GENERATOR_SCAFFOLD_TARGETS, scaffoldBinding } from '../src/commands/generate.js';
import { metadataFileName } from '../src/utils/metadata-file-name.js';
import { childEnv } from './helpers/serve-process.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
// One `resolve(HERE, …)` call per line: `check:cross-package-test-inputs`
// reconstructs this read by SOURCE SCAN.
const ON_RAMP_BIN = resolve(HERE, '../../..', 'packages/create-objectstack/bin/create-objectstack.js');

const PROJECT = 'my-app';

/** One re-export line of a Starter barrel: a PascalCase name, by name, from a `.js` sibling. */
const NEIGHBOUR = /^export \{ ([A-Z][A-Za-z0-9]*) \} from '\.\/([\w.-]+)\.js';$/;

/** Each generator's invocation. Every name is new to the Starter; `--object` names the object generated first. */
const RUNS: Record<string, { name: string; flags?: string[] }> = {
  object: { name: 'ticket' },
  view: { name: 'ticket' },
  action: { name: 'resolve_ticket', flags: ['--object', 'ticket'] },
  flow: { name: 'ticket_changed', flags: ['--object', 'ticket'] },
  dashboard: { name: 'ticket_board' },
  app: { name: 'helpdesk', flags: ['--object', 'ticket'] },
  skill: { name: 'triage' },
  picklist: { name: 'priority' },
  permission: { name: 'ticket_agent', flags: ['--object', 'ticket'] },
  dataset: { name: 'ticket_stats', flags: ['--object', 'ticket'] },
  form: { name: 'ticket_intake', flags: ['--object', 'ticket'] },
};

interface Generated {
  type: string;
  binding: string;
  /** The barrel's lines that were not there before this generator ran. */
  appended: string[];
  /** The scaffold file `metadataFileName` names, as written. */
  fileName: string;
  source: string | null;
}

let root: string;
let project: string;
let scaffoldExit: number;
/** Every re-export line the Starter's barrels ship, before any generator runs. */
let shipped: string[] = [];
const generated: Generated[] = [];

const barrelOf = (dir: string) => join(project, dir, 'index.ts');
const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
const lines = (text: string) => text.split('\n').filter((line) => line !== '');

/** `os generate …` in the project directory, in process; a refusal throws. */
async function osGenerate(argv: string[]): Promise<void> {
  const cwd = process.cwd();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`os generate ${argv.join(' ')} exited ${code ?? 0}`);
  }) as never);
  process.chdir(project);
  try {
    await Generate.run(argv);
  } finally {
    process.chdir(cwd);
    vi.restoreAllMocks();
  }
}

/** The names a module exports, and whether it carries a default export. */
function exportsOf(source: string): { named: string[]; hasDefault: boolean } {
  const file = ts.createSourceFile('scaffold.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const named: string[] = [];
  let hasDefault = false;
  for (const stmt of file.statements) {
    const exported = ts.canHaveModifiers(stmt) && (ts.getModifiers(stmt) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = ts.canHaveModifiers(stmt) && (ts.getModifiers(stmt) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    if (ts.isExportAssignment(stmt) || isDefault) hasDefault = true;
    else if (exported && ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) named.push(decl.name.getText(file));
    } else if (ts.isExportDeclaration(stmt)) {
      hasDefault ||= stmt.getText(file).includes('default');
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const element of stmt.exportClause.elements) named.push(element.name.text);
      }
    }
  }
  return { named, hasDefault };
}

beforeAll(async () => {
  root = mkdtempSync(join(HERE, '..', 'node_modules', '.generate-starter-barrel-shape-'));
  project = join(root, PROJECT);
  scaffoldExit = await new Promise<number>((done) => {
    execFile(process.execPath, [ON_RAMP_BIN, PROJECT, '--skip-install', '--skip-skills'], { cwd: root, env: childEnv({ NO_COLOR: '1' }) }, (err) => {
      done(err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0);
    });
  });
  if (scaffoldExit !== 0) return;

  // The barrels a generator appends to; `src/data` (seed rows) and the other
  // directories no generator writes into are not its neighbours.
  for (const dir of new Set(GENERATOR_SCAFFOLD_TARGETS.map((t) => t.defaultDir))) {
    for (const line of lines(read(barrelOf(dir)))) {
      if (line.startsWith('export {') && line !== 'export {};') shipped.push(line);
    }
  }

  for (const t of GENERATOR_SCAFFOLD_TARGETS) {
    const run = RUNS[t.type];
    if (!run) continue;
    if (t.type === 'app') {
      // The Starter holds one app; replace it, as an author would.
      const appsBarrel = barrelOf(t.defaultDir);
      for (const file of readdirSync(join(project, t.defaultDir))) {
        if (file.endsWith('.app.ts')) rmSync(join(project, t.defaultDir, file));
      }
      writeFileSync(appsBarrel, lines(read(appsBarrel)).filter((line) => !NEIGHBOUR.test(line)).map((line) => `${line}\n`).join(''));
    }
    const before = lines(read(barrelOf(t.defaultDir)));
    await osGenerate([t.type, run.name, ...(run.flags ?? [])]);
    const after = lines(read(barrelOf(t.defaultDir)));
    const fileName = metadataFileName(t.type, run.name) ?? '';
    generated.push({
      type: t.type,
      binding: scaffoldBinding(t.type, run.name),
      appended: after.filter((line) => !before.includes(line)),
      fileName,
      source: existsSync(join(project, t.defaultDir, fileName)) ? read(join(project, t.defaultDir, fileName)) : null,
    });
  }
}, 240_000);

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('the Starter, and the roster this file runs', () => {
  it('the on-ramp scaffolded the Starter', () => {
    expect(scaffoldExit).toBe(0);
  });

  it('every generator has a row, and every row ran', () => {
    expect(Object.keys(RUNS).sort()).toEqual(GENERATOR_SCAFFOLD_TARGETS.map((t) => t.type).sort());
    expect(generated.map((g) => g.type)).toEqual(GENERATOR_SCAFFOLD_TARGETS.map((t) => t.type));
  });

  it('every re-export line the Starter ships has the neighbours\' shape', () => {
    // Floor: the Starter's objects, views, datasets, dashboards, app and
    // permission sets each ship at least one line.
    expect(shipped.length).toBeGreaterThanOrEqual(6);
    for (const line of shipped) expect(line).toMatch(NEIGHBOUR);
  });
});

describe('each generator appends one line in the Starter\'s shape, naming what its file exports', () => {
  it.each(GENERATOR_SCAFFOLD_TARGETS.map((t) => t.type))('`os g %s`', (type) => {
    const g = generated.find((entry) => entry.type === type);
    expect(g, `os g ${type} did not run`).toBeDefined();
    const { binding, appended, fileName, source } = g!;
    // One line, in the neighbours' pattern, re-exporting the PascalCase
    // binding by name from the file that was written.
    expect(appended).toEqual([`export { ${binding} } from './${fileName.replace(/\.ts$/, '')}.js';`]);
    expect(appended[0]).toMatch(NEIGHBOUR);
    expect(binding).toMatch(/^[A-Z]/);
    // …and that file exports exactly that name, and no default.
    expect(source, `${fileName} was not written`).not.toBeNull();
    expect(exportsOf(source!)).toEqual({ named: [binding], hasDefault: false });
  });
});
