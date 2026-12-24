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
const SYSTEM_READ: EngineQueryOptions = { context: { isSystem: true } };
const SEED_CONFIG = {
  dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false,
} as any;
const APP_HOOK = { name: 'app_hook', object: THING.name, events: ['afterInsert'] };

describe('[#44337] a stored sample row is never inserted again, on SQLite', () => {
  let engine: ObjectQL;
  let noise: ExpectedReadRefusalCapture;

  beforeEach(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    // The engine's single-tenant probe reads a table this fixture never provisions.
    noise = captureExpectedReadRefusals(['sys_organization']);
    noise.captureDriver(driver);
    await driver.initObjects([THING]);
    engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(THING as any, 'com.objectstack.test.44337');
  });

  afterEach(async () => { await engine.destroy(); });

  const stored = async () => ((await engine.find(THING.name, SYSTEM_READ)) as Array<{ name: string }>).map((r) => r.name).sort();
  const load = async () => {
    const metadata = { getObject: async (n: string) => (n === THING.name ? THING : undefined) } as any;
    const { summary } = await new SeedLoaderService(engine as never, metadata, { info() {}, warn() {}, error() {}, debug() {} } as never).load({
      seeds: [{ object: THING.name, externalId: 'name', mode: 'upsert', env: ['prod', 'dev', 'test'], records: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] }],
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
});
