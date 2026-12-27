// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Rows that share a related record each carry it in a hook, an action and a
 * job body.
 *
 * `find(…, { expand })` reads a shared parent once and hands every row the same
 * object. The boundary into the sandbox used to write an object once per value,
 * so the first row carried its parent and every later row had no such key, with
 * no error anywhere. A body then summed, priced or picked from nothing.
 *
 * Measured in composition: a real `ObjectQL` on a real SQLite driver, the real
 * body-runner factories, and the real `QuickJSScriptRunner`. The job runs on its
 * worker thread, as it ships.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { build, type Options } from 'tsup';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { actionBodyRunnerFactory, hookBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { configureJobWorkerEntry, jobWorkersStarted } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const WAREHOUSE = {
  name: 'shared_warehouse',
  fields: { name: { type: 'text', name: 'name' }, factor: { type: 'number', name: 'factor' } },
};
const LEVEL = {
  name: 'shared_level',
  fields: {
    qty: { type: 'number', name: 'qty' },
    warehouse: { type: 'lookup', name: 'warehouse', reference: 'shared_warehouse' },
  },
};
const PROBE = { name: 'shared_probe', fields: { seen: { type: 'text', name: 'seen' } } };

const SYSTEM = { context: { isSystem: true } } as const;

/** What a body reads: per row, its quantity and its warehouse's name, or `missing`. */
const READ = `
  const rows = await ctx.api.object('shared_level').find({ orderBy: [{ field: 'qty', order: 'asc' }], expand: { warehouse: { object: 'shared_warehouse' } } });
  const seen = rows.map((r) => r.qty + ':' + (r.warehouse && r.warehouse.name ? r.warehouse.name + '*' + r.warehouse.factor : 'missing')).join(' ');
`;
const EVERY_ROW = '1:Main*2 2:Main*2 3:Main*2';

let workdir: string;
beforeAll(async () => {
  // This package runs from source under vitest, with no built worker beside it:
  // bundle the one it ships, as `quickjs-job-worker.test.ts` does and says why.
  workdir = mkdtempSync(fileURLToPath(new URL('../../node_modules/.shared-record-test-', import.meta.url)));
  const { jobWorkerConfig } = (await import(new URL('../../tsup.config.ts', import.meta.url).href)) as { jobWorkerConfig: Options };
  await build({ ...jobWorkerConfig, outDir: workdir, format: ['esm'], sourcemap: false, config: false, silent: true });
}, 60_000);
afterAll(() => rmSync(workdir, { recursive: true, force: true }));

describe('three rows that share one parent each carry it, read with `expand` from a body', () => {
  const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
  let engine: ObjectQL;
  let dir: string;

  beforeEach(async () => {
    configureJobWorkerEntry({ url: pathToFileURL(join(workdir, 'quickjs-job-worker.js')) });
    dir = mkdtempSync(join(tmpdir(), 'os-shared-record-'));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    await driver.initObjects([WAREHOUSE, LEVEL, PROBE]);
    engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of [WAREHOUSE, LEVEL, PROBE]) engine.registry.registerObject(object as any, 'shared');
    const main: any = await engine.insert('shared_warehouse', { name: 'Main', factor: 2 }, SYSTEM);
    for (const qty of [1, 2, 3]) await engine.insert('shared_level', { qty, warehouse: main.id }, SYSTEM);
  });

  afterEach(async () => {
    configureJobWorkerEntry(undefined);
    await engine.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  const probes = async (): Promise<string[]> => {
    const all: EngineQueryOptions = SYSTEM;
    return ((await engine.find('shared_probe', all)) as any[]).map((r) => r.seen);
  };

  it('a hook body', async () => {
    engine.setDefaultBodyRunner(hookBodyRunnerFactory(runner, { ql: engine, appId: 'shared' }));
    bindHooksToEngine(engine, [{
      name: 'shared_hook', object: 'shared_probe', events: ['beforeInsert'],
      body: { language: 'js', source: `${READ} ctx.input.seen = seen;`, capabilities: ['api.read'] },
    } as any], { packageId: 'shared' });
    await engine.insert('shared_probe', { seen: 'nothing' }, SYSTEM);
    expect(await probes()).toEqual([EVERY_ROW]);
  }, 30_000);

  it('an action body, which also returns the rows it read', async () => {
    const run = actionBodyRunnerFactory(runner, { ql: engine, appId: 'shared' })({
      name: 'shared_action', objectName: 'shared_level', type: 'script',
      body: { language: 'js', source: `${READ} return { seen, rows };`, capabilities: ['api.read'] },
    })!;
    const answer = (await run({ params: {}, engine })) as { seen: string; rows: any[] };
    expect(answer.seen).toBe(EVERY_ROW);
    expect(answer.rows.map((r) => r.warehouse?.name)).toEqual(['Main', 'Main', 'Main']);
  }, 30_000);

  it('a job body, on its worker thread', async () => {
    const started = jobWorkersStarted();
    const run = jobBodyRunnerFactory(runner, { ql: engine, appId: 'shared' })({
      name: 'shared_job',
      body: { language: 'js', source: `${READ} await ctx.api.object('shared_probe').insert({ seen });`, capabilities: ['api.read', 'api.write'] },
    })!;
    await run({ jobId: 'run_1' });
    expect(await probes()).toEqual([EVERY_ROW]);
    expect(jobWorkersStarted()).toBe(started + 1);
  }, 60_000);
});
