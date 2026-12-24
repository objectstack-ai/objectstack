// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 90 — spawns the real producer once per single-cause fixture: five spawns of the source CLI, `os build` over the divergent container in both faces, the `packages[]` stack and the two controls; each spawn's floor is the source entry loading all 72 commands (about 8.5 s, `os --version` included); slowest CI reading 66.67 s (run 40204927516) in the window of shard-timings refresh run 40275747937 (PR #25960), over 10 s in 4 of 4 runs that executed it, x 1.25, rounded up

/**
 * [#20393] `os build` refuses a `views:` container whose own `name` disagrees
 * with the object key it binds to — the stack `os serve` refuses at boot —
 * says so in the boot registrar's own words, and writes NO artifact.
 *
 * ## The defect, measured before the fix
 *
 * On an `os init -t app` project with a view `{ name: 'order_line', object:
 * 'my_app_order_line', list: {…} }`, `os build` exited 0 and wrote
 * `dist/objectstack.json` carrying that container; `os serve`, booting that
 * artifact with no config, exited 1 with "Invalid `views:` container from
 * manifest 'com.example.my-app': the container's own `name` is 'order_line',
 * which disagrees with the object key it binds to, 'my_app_order_line' …".
 * `os validate` had refused the same stack since #20331; the build — the door
 * that SHIPS — did not, so it shipped the failure.
 *
 * ## One judge, one walk
 *
 * `compile.ts` makes the call `validate.ts` makes: `findViewContainerNameRefusals`
 * over the parsed stack, which hands each entry to `@objectstack/objectql`'s
 * `viewContainerNameRefusal` — the function the boot loop throws the answer of.
 * So the pins below assert EQUALITY with the message the boot registrar
 * actually throws for the same payload, driven through `ObjectQL.registerApp`,
 * rather than a literal copy of the words.
 *
 * The CLI runs through `bin/run-dev.js` (source, under `node`); its dependencies —
 * `@objectstack/objectql` among them — resolve through `exports` to `dist/`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObjectQL, unboundViewContainer } from '@objectstack/objectql';
import { childEnv } from './helpers/serve-process.js';
import { defineStackSource, linkSpec } from './helpers/define-stack-fixture.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');
/** A cold spawn of the CLI source entry runs well past vitest's 5 s default. */
const SPAWN_TIMEOUT_MS = 120_000;
/** `os build`'s default `--output`, relative to the working directory. */
const ARTIFACT = join('dist', 'objectstack.json');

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

const NS = 'bvcn';
const ID = `com.example.${NS}`;
const OBJECT = `${NS}_order_line`;

const orderLineObject = (name: string) => ({
  name,
  label: 'Order Line',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' } },
});

const container = (object: string, viewName: string | undefined) => ({
  ...(viewName === undefined ? {} : { name: viewName }),
  label: 'Order Line',
  object,
  list: { type: 'grid', columns: [{ field: 'name' }] },
});

/** A one-package stack, as data — written to disk as the config AND handed to boot. */
function stack(viewName: string | undefined): Record<string, unknown> {
  return {
    manifest: { id: ID, name: NS, version: '1.0.0', type: 'app', namespace: NS },
    objects: [orderLineObject(OBJECT)],
    views: [container(OBJECT, viewName)],
  };
}

const reads = (object: string) => ({ type: 'grid', columns: ['name'], data: { provider: 'object', object } });

/** The second container binds to no object: its two views read two objects, and it names neither. */
const unbound = { listViews: { orders: reads(`${NS}_order`), notes: reads(`${NS}_note`) } };
const unboundStack = (): Record<string, unknown> => ({
  ...stack(undefined),
  objects: [orderLineObject(OBJECT), orderLineObject(`${NS}_order`), orderLineObject(`${NS}_note`)],
  views: [container(OBJECT, undefined), unbound],
});

/** Bound only through its `listViews`, to an object of the stack or the platform's; the last name is nobody's. */
const namesStack = (): Record<string, unknown> => ({
  ...stack(undefined),
  views: [OBJECT, 'sys_approval_request', 'order_line'].map((object) => ({ listViews: { mine: reads(object) } })),
});

/** Top-level `views` beside a package body whose container reads a misspelt name, which only that package's own rule run sees. */
const packageBodyStack = (): Record<string, unknown> => ({
  views: [container(OBJECT, undefined)],
  packages: [
    { manifest: { ...(stack(undefined).manifest as object), objects: [orderLineObject(OBJECT)], views: [{ listViews: { mine: reads('order_line') } }] } },
  ],
});

/**
 * A `packages[]` stack (ADR-0130 D4): the load path registers each body under
 * its own id and never the top level. The divergent container sits in the
 * SECOND body; the first carries a matching one, which must not be reported.
 */
const CORE_ID = 'com.example.bvcn-core';
const ORDERS_ID = 'com.example.bvcn-orders';
const ordersBody = {
  id: ORDERS_ID,
  name: 'bvcn_orders',
  version: '1.0.0',
  type: 'app',
  objects: [orderLineObject('bvcn_orders_line')],
  views: [container('bvcn_orders_line', 'order_line')],
};
function packagesStack(): Record<string, unknown> {
  return {
    packages: [
      {
        manifest: {
          id: CORE_ID,
          name: 'bvcn_core',
          version: '1.0.0',
          type: 'app',
          objects: [orderLineObject('bvcn_core_line')],
          views: [container('bvcn_core_line', 'bvcn_core_line')],
        },
      },
      { manifest: ordersBody },
    ],
  };
}

/**
 * What the boot registrar throws for a payload, driven the way the load path
 * drives it: one body into `registerApp`.
 */
function bootRefusal(payload: Record<string, unknown>): any {
  try {
    new ObjectQL().registerApp(payload);
  } catch (e) {
    return e;
  }
  return undefined;
}

/** A one-package stack (or its artifact) as `AppPlugin` hands it: `{ ...manifest, ...stack }`. */
const asBootPayload = (s: Record<string, unknown>) => ({ ...(s.manifest as Record<string, unknown>), ...s });

const dirs: Record<string, string> = {};
let root = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-build-view-container-name-'));
  const make = (label: string, s: Record<string, unknown>) => {
    const dir = join(root, label);
    mkdirSync(dir, { recursive: true });
    // A `defineStack` config (#20367 ruling B: `os build` refuses any other
    // default export), spec linked in — the `validate-view-container-name` twin.
    writeFileSync(join(dir, 'objectstack.config.ts'), defineStackSource(s));
    linkSpec(dir);
    dirs[label] = dir;
  };
  make('divergent-json', stack('order_line'));
  make('divergent-text', stack('order_line'));
  make('divergent-packages', packagesStack());
  make('matching', stack(OBJECT));
  make('anonymous', stack(undefined));
  make('unbound', unboundStack());
  make('names', namesStack());
  make('package-body', packageBodyStack());
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('#20393 — os build refuses what the boot registrar refuses, in its words, and ships nothing', () => {
  it('premise: the boot registrar refuses both divergent payloads, and accepts both controls', () => {
    // Without this, the pins below could agree with a boot loop that had
    // stopped refusing anything.
    const refusal = bootRefusal(asBootPayload(stack('order_line')));
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal.code).toBe('VALIDATION_ERROR');
    expect(bootRefusal(ordersBody)).toBeInstanceOf(Error);
    expect(bootRefusal(asBootPayload(stack(OBJECT)))).toBeUndefined();
    expect(bootRefusal(asBootPayload(stack(undefined)))).toBeUndefined();
  });

  it('THE PIN: --json exits 1, reports the boot registrar\'s refusal verbatim, and writes no artifact', async () => {
    const dir = dirs['divergent-json'];
    const run = await runCli(['build', '--json'], dir);
    const payload = payloadOf(run, 'divergent --json');
    expect(run.code).toBe(1);
    expect(payload.success).toBe(false);
    expect(Array.isArray(payload.errors)).toBe(true);
    expect(payload.errors).toHaveLength(1);

    const boot = bootRefusal(asBootPayload(stack('order_line')));
    const [row] = payload.errors;
    expect(row.message).toBe(boot.message);
    // The envelope boot throws with, carried onto the row.
    expect(row.code).toBe(boot.code);
    expect(row.httpStatus).toBe(boot.httpStatus);
    expect(row.path).toBe('views[0]');
    // The point of the card: the door that ships ships nothing.
    expect(existsSync(join(dir, ARTIFACT)), 'os build wrote an artifact the server refuses at boot').toBe(false);
  }, SPAWN_TIMEOUT_MS);

  it('the text face exits 1, prints the same words, and writes no artifact', async () => {
    const dir = dirs['divergent-text'];
    const run = await runCli(['build'], dir);
    expect(run.code).toBe(1);
    expect(run.stdout).not.toContain('Build complete');
    expect(run.stdout).toContain(bootRefusal(asBootPayload(stack('order_line'))).message);
    expect(existsSync(join(dir, ARTIFACT))).toBe(false);
  }, SPAWN_TIMEOUT_MS);

  it('a `packages[]` stack: the body boot refuses is refused under its own id, and the matching one is not', async () => {
    const dir = dirs['divergent-packages'];
    const run = await runCli(['build', '--json'], dir);
    const payload = payloadOf(run, 'packages --json');
    expect(run.code).toBe(1);
    expect(payload.success).toBe(false);
    expect(payload.errors).toHaveLength(1);
    const [row] = payload.errors;
    expect(row.path).toBe('packages[1].manifest.views[0]');
    expect(row.message).toBe(bootRefusal(ordersBody).message);
    expect(row.message).toContain(`from manifest '${ORDERS_ID}'`);
    expect(existsSync(join(dir, ARTIFACT))).toBe(false);
  }, SPAWN_TIMEOUT_MS);

  it('CONTROL: a container whose `name` matches its object builds, and the artifact it writes boots', async () => {
    const dir = dirs.matching;
    const run = await runCli(['build', '--json'], dir);
    const payload = payloadOf(run, 'matching --json');
    expect(payload.success, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    expect(run.code).toBe(0);
    const artifact = JSON.parse(readFileSync(join(dir, ARTIFACT), 'utf8')) as Record<string, unknown>;
    expect(bootRefusal(asBootPayload(artifact))).toBeUndefined();
  }, SPAWN_TIMEOUT_MS);

  it('CONTROL: a container with no `name` builds — the shape boot also accepts', async () => {
    const dir = dirs.anonymous;
    const run = await runCli(['build', '--json'], dir);
    const payload = payloadOf(run, 'anonymous --json');
    expect(payload.success, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    expect(run.code).toBe(0);
    expect(existsSync(join(dir, ARTIFACT))).toBe(true);
  }, SPAWN_TIMEOUT_MS);

  it('a container that binds to no object still builds, and the text face says so in the boot log\'s words', async () => {
    const run = await runCli(['build'], dirs.unbound);
    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(run.stdout).toContain(unboundViewContainer(unbound)!.message);
    expect(run.stdout).toContain(unboundViewContainer(unbound)!.hint);
    expect(existsSync(join(dirs.unbound, ARTIFACT))).toBe(true);
  }, SPAWN_TIMEOUT_MS);

  it('a container whose `listViews` read a name no object carries fails the build, and emits no artifact', async () => {
    const run = await runCli(['build', '--json'], dirs.names);
    expect(run.code).toBe(1);
    const { issues } = JSON.parse(run.stdout) as { issues: Array<{ rule: string; path: string }> };
    expect(issues.map(({ rule, path }) => [rule, path])).toEqual([['object-reference-unknown', 'views[2].object']]);
    expect(existsSync(join(dirs.names, ARTIFACT))).toBe(false);
  }, SPAWN_TIMEOUT_MS);

  it('the same name in a package body fails the build beside top-level `views`, and emits no artifact', async () => {
    const run = await runCli(['build', '--json'], dirs['package-body']);
    expect(run.code).toBe(1);
    expect(run.stdout).toContain('"object-reference-unknown"');
    expect(existsSync(join(dirs['package-body'], ARTIFACT))).toBe(false);
  }, SPAWN_TIMEOUT_MS);
});
