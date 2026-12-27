// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44337] A stored sample row is never inserted a second time, on a real
 * SQLite database with its own transactions. The cases by themselves are in
 * `packages/objectql/src/seed-stored-rows-once.test.ts`, over a stand-in driver.
 *
 * Which rows a failing `afterInsert` hook leaves is the engine's answer, not
 * the database's: a hook an app declares runs in a transaction and takes its
 * rows with it; one registered in code runs after they are committed.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { captureExpectedReadRefusals, type ExpectedReadRefusalCapture } from './expected-read-refusal-noise.js';

const THING = { name: 'sr_thing', fields: { name: { type: 'text' } } };
/** Declares its own id field, so the loader makes no ids for it ([#44379]) and the driver does. */
const OWN_ID = { name: 'sr_own_id', fields: { id: { type: 'text' }, name: { type: 'text' } } };
const SYSTEM_READ: EngineQueryOptions = { context: { isSystem: true } };
const SEED_CONFIG = {
  dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false,
} as any;
const APP_HOOK = { name: 'app_hook', object: THING.name, events: ['afterInsert'] };

describe('[#44337] a stored sample row is never inserted again, on SQLite', () => {
  let engine: ObjectQL;
  let statements: string[];
  let noise: ExpectedReadRefusalCapture;

  beforeEach(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    // The engine's single-tenant probe reads a table this fixture never provisions.
    noise = captureExpectedReadRefusals(['sys_organization']);
    noise.captureDriver(driver);
    await driver.initObjects([THING, OWN_ID]);
    statements = [];
    driver.getKnex().on('query', (query: { sql: string }) => { statements.push(query.sql); });
    engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of [THING, OWN_ID]) engine.registry.registerObject(object as any, 'com.objectstack.test.44337');
  });

  afterEach(async () => { await engine.destroy(); });

  const stored = async () => ((await engine.find(THING.name, SYSTEM_READ)) as Array<{ name: string }>).map((r) => r.name).sort();
  const load = async (object = THING) => {
    const metadata = { getObject: async (n: string) => (n === object.name ? object : undefined) } as any;
    const { summary } = await new SeedLoaderService(engine as never, metadata, { info() {}, warn() {}, error() {}, debug() {} } as never).load({
      seeds: [{ object: object.name, externalId: 'name', mode: 'upsert', env: ['prod', 'dev', 'test'], records: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] }],
      config: SEED_CONFIG,
    } as never);
    return [summary.totalInserted, summary.totalErrored];
  };
  const throwFor = (only: string[], meta?: object) => engine.registerHook('afterInsert', (ctx: any) => {
    if (only.includes(ctx.result.name)) throw new Error('The network hook failed.');
  }, { object: THING.name, ...(meta ? { meta } : {}) } as any);

  it('a hook in code: the rows are committed, stay once, and are all reported', async () => {
    throwFor(['B']);
    expect(await load()).toEqual([0, 3]);
    expect(await stored()).toEqual(['A', 'B', 'C']);
  });

  it('a hook of the app: its transaction takes the batch back, and each row is tried alone', async () => {
    throwFor(['B'], APP_HOOK);
    expect(await load()).toEqual([2, 1]);
    expect(await stored()).toEqual(['A', 'C']);
  });

  it.each([
    ['commits', false, ['A', 'B', 'C']],
    ['rolls back', true, []],
  ])('inside a transaction the caller holds and %s: a row is stored once or not at all', async (_n, givesUp, left) => {
    throwFor(['B'], APP_HOOK);
    const outer = engine.transaction(async () => {
      expect(await load()).toEqual([0, 3]);
      if (givesUp) throw new Error('caller gives up');
    });
    await (givesUp ? expect(outer).rejects.toThrow('caller gives up') : outer);
    expect(await stored()).toEqual(left);
  });

  it('[#44379] a clean load: ids, hooks and statements are the same whether the loader or the driver makes the ids', async () => {
    const loads = [];
    for (const object of [THING, OWN_ID]) {
      const hooks: string[] = [];
      for (const event of ['beforeInsert', 'afterInsert']) {
        engine.registerHook(event, (ctx: any) => { hooks.push(`${event} ${(ctx.result ?? ctx.input.data).name}`); }, { object: object.name } as any);
      }
      statements.length = 0;
      const counts = await load(object as typeof THING);
      const sent = statements.map((sql) => sql.replaceAll(object.name, 'OBJECT'));
      const rows = (await engine.find(object.name, SYSTEM_READ)) as Array<{ id: string }>;
      expect(rows.map((r) => r.id)).toEqual(rows.map(() => expect.stringMatching(/^[A-Za-z0-9_-]{16}$/)));
      loads.push({ counts, hooks, sent });
    }
    expect(loads[0]).toEqual(loads[1]);
    expect(loads[0]!.counts).toEqual([3, 0]);
    expect(loads[0]!.hooks).toHaveLength(6);
    expect(loads[0]!.sent.filter((sql) => /^insert into .OBJECT/i.test(sql))).toHaveLength(1);
  });
});
