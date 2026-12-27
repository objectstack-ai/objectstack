// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A script that reads its bulk condition from an empty variable is refused and
 * changes no row, from an action body and from a hook body.
 *
 * Measured before the refusal, in this composition (a real
 * `QuickJSScriptRunner`, a real `ObjectQL`, a real SQLite driver, a
 * system-context api): `delete({ where: ctx.input.filter, multi: true })` with
 * no `filter` deleted both rows and answered 2, and `update` overwrote both.
 * The engine's own cases live in `@objectstack/objectql`'s
 * `engine-unscoped-multi-write-dispatch.test.ts`; this file pins that the empty
 * key crosses the sandbox and the refusal comes back to the author.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { QuickJSScriptRunner } from './quickjs-runner.js';
import type { ScriptContext, ScriptOrigin } from './script-runner.js';

const OBJECT = {
  name: 'empty_where_deal',
  fields: { stage: { type: 'text', name: 'stage' } },
};
const SYSTEM: EngineQueryOptions = { context: { isSystem: true } };
const runner = new QuickJSScriptRunner({ actionTimeoutMs: 10_000, hookTimeoutMs: 10_000 });

const ORIGINS: ReadonlyArray<ScriptOrigin> = [
  { kind: 'action', name: 'sweep' },
  { kind: 'hook', name: 'sweep' },
];

describe.each(ORIGINS)('a bulk write from a $kind body whose condition is empty', (origin) => {
  let engine: ObjectQL;

  beforeEach(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([OBJECT]);
    engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.registry.registerObject(OBJECT as any);
    await engine.insert(OBJECT.name, { id: 'r1', stage: 'won' }, { context: { isSystem: true } });
    await engine.insert(OBJECT.name, { id: 'r2', stage: 'lost' }, { context: { isSystem: true } });
  });

  afterEach(async () => { await engine.destroy(); });

  const run = async (call: string): Promise<unknown> => (await runner.run(
    { language: 'js', source: `return await ctx.api.object('${OBJECT.name}').${call};`, capabilities: ['api.read', 'api.write'] },
    { input: {}, api: engine.createContext({ isSystem: true } as any) } as ScriptContext,
    { origin },
  )).value;

  const stages = async (): Promise<string[]> =>
    ((await engine.find(OBJECT.name, SYSTEM)) as Array<{ id: string; stage: string }>)
      .map((r) => `${r.id}:${r.stage}`).sort();

  it.each([
    ['delete, where from a missing input', 'delete({ where: ctx.input.filter, multi: true })'],
    ['delete, where null', 'delete({ where: null, multi: true })'],
    ['delete, the filter spelling', 'delete({ filter: ctx.input.filter, multi: true })'],
    ['delete, an id given as an option', 'delete({ id: ctx.input.id, multi: true })'],
    ['delete, a null id given as an option', 'delete({ id: null, multi: true })'],
    ['update, an id given as an option', "update({ stage: 'swept' }, { id: ctx.input.id, multi: true })"],
    ['update, where from a missing input', "update({ stage: 'swept' }, { where: ctx.input.filter, multi: true })"],
    ['update, where null', "update({ stage: 'swept' }, { where: null, multi: true })"],
    ['update, the filter spelling', "update({ stage: 'swept' }, { filter: ctx.input.filter, multi: true })"],
  ])('%s: refused, and no row changes', async (_label, call) => {
    await expect(run(call)).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(await stages()).toEqual(['r1:won', 'r2:lost']);
  });

  it.each([
    ['no condition at all', 'delete({ multi: true })', []],
    ['where: {}', 'delete({ where: {}, multi: true })', []],
    ['a condition', "delete({ where: { stage: 'won' }, multi: true })", ['r2:lost']],
    ['no condition at all, update', "update({ stage: 'swept' }, { multi: true })", ['r1:swept', 'r2:swept']],
    ['where: {}, update', "update({ stage: 'swept' }, { where: {}, multi: true })", ['r1:swept', 'r2:swept']],
    ['a condition, update', "update({ stage: 'swept' }, { where: { stage: 'won' }, multi: true })", ['r1:swept', 'r2:lost']],
  ])('CONTROL %s still runs', async (_label, call, left) => {
    await run(call);
    expect(await stages()).toEqual(left);
  });
});
