// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 30 — spawns the real producer once per single-cause fixture: eight CLI spawns, `os validate --json` over seven fixtures and its text face over one of them, every one a distinct pair; the number is from the four spawns over three fixtures the file had before #44696, no CI reading of the eight yet: slowest CI reading 20.34 s (run 40392443783) of the three scheduled CI runs after the oclif test manifest (PR #26256: 40392443783, 40424746941, 40447801748), x 1.25, rounded up

/**
 * [#20331] `os validate` refuses a `views:` container whose own `name`
 * disagrees with the object key it binds to — the stack `os serve` refuses at
 * boot — and says so in the boot registrar's own words.
 *
 * ## The defect, measured before the fix
 *
 * On an `os init -t app` project with a view `{ name: 'order_line', object:
 * 'my_app_order_line', list: {…} }`, `os validate` exited 0 (`✓ Validation
 * passed`, `UI: 1 Views`) and `os serve --dev` exited 1 with "Invalid `views:`
 * container from manifest 'com.example.my-app': the container's own `name` is
 * 'order_line', which disagrees with the object key it binds to,
 * 'my_app_order_line' …". The author-time judge of what the runtime accepts
 * passed a stack the runtime refuses.
 *
 * ## One judge
 *
 * The check lives in `@objectstack/objectql`'s `viewContainerNameRefusal`; the
 * boot loop throws what it returns and `os validate` reports it. So the
 * headline pin below asserts EQUALITY with the message the boot registrar
 * actually throws for the same stack — driven through `ObjectQL.registerApp`
 * with the payload `AppPlugin` hands it — rather than a literal copy of the
 * words, which would be a second spelling of them.
 *
 * The CLI runs through `bin/run-dev.js` (source, under `node`); its dependencies —
 * `@objectstack/objectql` among them — resolve through `exports` to `dist/`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObjectQL } from '@objectstack/objectql';
import { childEnv } from './helpers/serve-process.js';
import { defineStackSource, linkSpec } from './helpers/define-stack-fixture.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');
/** A cold spawn of the CLI source entry runs well past vitest's 5 s default. */
const SPAWN_TIMEOUT_MS = 120_000;

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd: string): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { cwd, maxBuffer: 16 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
      (err, stdout, stderr) => {
        resolvePromise({
          code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

function payloadOf(run: Run, label: string): Record<string, any> {
  try {
    return JSON.parse(run.stdout) as Record<string, any>;
  } catch {
    throw new Error(`${label}: stdout was not one JSON document (exit ${run.code})\n${run.stdout}\n${run.stderr}`);
  }
}

const NS = 'vcn';
const ID = `com.example.${NS}`;
const OBJECT = `${NS}_order_line`;

/** The stack, as data — written to disk as the config AND handed to boot. */
function stack(viewName: string | undefined): Record<string, unknown> {
  return {
    manifest: { id: ID, name: NS, version: '1.0.0', type: 'app', namespace: NS },
    objects: [
      {
        name: OBJECT,
        label: 'Order Line',
        sharingModel: 'private',
        fields: { name: { type: 'text', label: 'Name' } },
      },
    ],
    views: [
      {
        ...(viewName === undefined ? {} : { name: viewName }),
        label: 'Order Line',
        object: OBJECT,
        list: { type: 'grid', columns: [{ field: 'name' }] },
      },
    ],
  };
}

const reads = (object: string) => ({ type: 'grid', columns: ['name'], data: { provider: 'object', object } });

/**
 * A container bound only through its `listViews`, one that binds to nothing
 * (its views read two objects), and an app opening the first one's view, once
 * by its name and once by a name it does not have.
 */
function listViewsStack(): Record<string, unknown> {
  const base = stack(undefined);
  const [line] = base.objects as Array<Record<string, unknown>>;
  const opens = (id: string, viewName: string) => ({ id, type: 'object', label: id, objectName: OBJECT, viewName });
  return {
    ...base,
    objects: [line, { ...line, name: `${NS}_order` }, { ...line, name: `${NS}_note` }],
    views: [
      { listViews: { waiting_on_me: reads(OBJECT) } },
      { listViews: { orders: reads(`${NS}_order`), notes: reads(`${NS}_note`) } },
    ],
    apps: [{ name: NS, label: 'Orders', navigation: [opens('nav_right', 'waiting_on_me'), opens('nav_wrong', 'waiting_on_you')] }],
  };
}

/**
 * Three containers bound only through their `listViews`: to an object of the
 * stack, to an object the platform provides, and to the first one's name
 * without its namespace prefix, which no object carries.
 */
function namesStack(): Record<string, unknown> {
  return {
    ...stack(undefined),
    views: [OBJECT, 'sys_approval_request', 'order_line'].map((object) => ({ listViews: { mine: reads(object) } })),
  };
}

/**
 * Top-level `views` beside a package body whose container reads a misspelt
 * name: the rules' run over the whole stack sees the top-level views alone, so
 * the run over that package is the one that can say it.
 */
function packageBodyStack(): Record<string, unknown> {
  const { manifest, objects } = stack(undefined);
  return {
    views: [{ object: OBJECT, list: reads(OBJECT) }],
    packages: [{ manifest: { ...(manifest as object), objects, views: [{ listViews: { mine: reads('order_line') } }] } }],
  };
}

/**
 * A package whose container is bound only through its `listViews`, beside a
 * page on an object nothing declares, a widget on a dataset of a package it
 * does not depend on, and a tool record on a flow nothing declares. The three
 * are for the run over that package alone to say.
 */
function ownRunStack(): Record<string, unknown> {
  const { manifest, objects } = stack(undefined);
  const layout = { x: 0, y: 0, w: 6, h: 4 };
  return {
    manifest,
    objects: [{ ...(objects as object[])[0], name: `${NS}_note` }],
    views: [{ object: `${NS}_note`, list: reads(`${NS}_note`) }],
    packages: [
      {
        manifest: {
          ...(manifest as object), id: `${ID}.orders`, type: 'module', objects,
          datasets: [{
            name: 'line_totals', label: 'Lines', object: OBJECT,
            measures: [{ name: 'line_count', label: 'Lines', aggregate: 'count' }], dimensions: [{ name: 'name', field: 'name' }],
          }],
        },
      },
      {
        manifest: {
          ...(manifest as object), id: `${ID}.desk`, type: 'module',
          views: [{ listViews: { mine: reads(OBJECT) } }],
          pages: [{
            name: `${NS}_home`, label: 'Home', type: 'home',
            regions: [{ name: 'main', components: [{ type: 'object-grid', properties: { objectName: `${NS}_order_lnie`, columns: ['name'] } }] }],
          }],
          dashboards: [{
            name: `${NS}_board`, label: 'Board',
            widgets: [{ id: 'total', title: 'Total', type: 'metric', dataset: 'line_totals', values: ['line_count'], layout }],
          }],
          tools: [{
            name: `${NS}_close`, label: 'Close', description: 'Closes a line', parameters: { type: 'object', properties: {} },
            binding: { type: 'flow', name: 'nowhere_flow' }, effect: 'write',
          }],
        },
      },
    ],
  };
}

/**
 * What the boot registrar throws for this stack, driven the way `AppPlugin`
 * drives it: `{ ...manifest, ...stack }` into `registerApp`.
 */
function bootRefusal(s: Record<string, unknown>): any {
  const payload = { ...(s.manifest as Record<string, unknown>), ...s };
  try {
    new ObjectQL().registerApp(payload);
  } catch (e) {
    return e;
  }
  return undefined;
}

const dirs: Record<string, string> = {};
let root = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-validate-view-container-name-'));
  const make = (label: string, s: Record<string, unknown>) => {
    const dir = join(root, label);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'objectstack.config.ts'), defineStackSource(s));
    linkSpec(dir);
    dirs[label] = dir;
  };
  make('divergent', stack('order_line'));
  make('matching', stack(OBJECT));
  make('anonymous', stack(undefined));
  make('listViews', listViewsStack());
  make('names', namesStack());
  make('packageBody', packageBodyStack());
  make('ownRun', ownRunStack());
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('#20331 — os validate refuses what the boot registrar refuses, in its words', () => {
  it('premise: the boot registrar refuses the divergent stack, and accepts both controls', () => {
    // Without this, the pins below could agree with a boot loop that had
    // stopped refusing anything.
    const refusal = bootRefusal(stack('order_line'));
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal.code).toBe('VALIDATION_ERROR');
    expect(bootRefusal(stack(OBJECT))).toBeUndefined();
    expect(bootRefusal(stack(undefined))).toBeUndefined();
  });

  it('THE PIN: --json exits 1 and reports the boot registrar\'s refusal, message equal to what boot throws', async () => {
    const run = await runCli(['validate', '--json'], dirs.divergent);
    const payload = payloadOf(run, 'divergent --json');
    expect(run.code).toBe(1);
    expect(payload.valid).toBe(false);
    expect(Array.isArray(payload.errors)).toBe(true);
    expect(payload.errors).toHaveLength(1);

    const boot = bootRefusal(stack('order_line'));
    const [row] = payload.errors;
    expect(row.message).toBe(boot.message);
    // The envelope boot throws with, carried onto the row.
    expect(row.code).toBe(boot.code);
    expect(row.httpStatus).toBe(boot.httpStatus);
    expect(row.path).toBe('views[0]');
  }, SPAWN_TIMEOUT_MS);

  it('the text face exits 1 and prints the same words', async () => {
    const run = await runCli(['validate'], dirs.divergent);
    expect(run.code).toBe(1);
    expect(run.stdout).not.toContain('Validation passed');
    expect(run.stdout).toContain(bootRefusal(stack('order_line')).message);
  }, SPAWN_TIMEOUT_MS);

  it('CONTROL: a container whose `name` matches its object validates', async () => {
    const run = await runCli(['validate', '--json'], dirs.matching);
    const payload = payloadOf(run, 'matching --json');
    expect(payload.valid, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    expect(run.code).toBe(0);
  }, SPAWN_TIMEOUT_MS);

  it('CONTROL: a container with no `name` validates — the shape boot also accepts', async () => {
    const run = await runCli(['validate', '--json'], dirs.anonymous);
    const payload = payloadOf(run, 'anonymous --json');
    expect(payload.valid, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    expect(run.code).toBe(0);
  }, SPAWN_TIMEOUT_MS);

  it('a container bound through its `listViews` gives its object list views; one that binds to nothing warns', async () => {
    const run = await runCli(['validate', '--json'], dirs.listViews);
    const payload = payloadOf(run, 'listViews --json');
    expect(run.code).toBe(1);
    // The right `viewName` resolves and the wrong one is refused: before the
    // container bound, the object had no list view and neither was judged.
    expect(payload.errors.map((e: any) => e.rule)).toEqual(['view-ref-nav-view-missing']);
    expect(payload.errors[0].where).toContain('nav_wrong');
    const unbound = payload.warnings.filter((w: any) => w.rule === 'view-container-unbound');
    expect(unbound.map((w: any) => w.path)).toEqual(['views[1]']);
    for (const named of ['listViews.orders', 'listViews.notes']) expect(unbound[0].message).toContain(named);
  }, SPAWN_TIMEOUT_MS);

  it('a container whose `listViews` read a name no object carries is refused; a declared and a platform object pass', async () => {
    const run = await runCli(['validate', '--json'], dirs.names);
    const payload = payloadOf(run, 'names --json');
    expect(run.code).toBe(1);
    // Bound, it registers without a word at boot and serves its view to no
    // object, so this is the only place the author hears of the name.
    expect(payload.errors.map((e: any) => [e.rule, e.path])).toEqual([['object-reference-unknown', 'views[2].object']]);
    expect(payload.errors[0].hint).toContain(OBJECT);
    expect(JSON.stringify(payload.warnings)).not.toContain('views[');
  }, SPAWN_TIMEOUT_MS);

  it('the same name in a package body is refused beside top-level `views`, under that package', async () => {
    const run = await runCli(['validate', '--json'], dirs.packageBody);
    const payload = payloadOf(run, 'packageBody --json');
    expect(run.code).toBe(1);
    expect(payload.errors.map((e: any) => [e.package, e.rule, e.path])).toEqual([[ID, 'object-reference-unknown', 'views[0].object']]);
  }, SPAWN_TIMEOUT_MS);

  it('a package with such a container is still held to its pages, widgets and tool records', async () => {
    const run = await runCli(['validate', '--json'], dirs.ownRun);
    const payload = payloadOf(run, 'ownRun --json');
    expect(run.code).toBe(1);
    expect(payload.errors.map((e: any) => [e.package, e.rule]).sort()).toEqual([
      [`${ID}.desk`, 'ai-tool-binding-target-unknown'], [`${ID}.desk`, 'page-object-unknown'], [`${ID}.desk`, 'widget-dataset-unknown'],
    ]);
  }, SPAWN_TIMEOUT_MS);
});
