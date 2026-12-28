// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44073] `sys_user_position`'s unit-less guard, `uniq_sys_user_position_unitless`,
 * stands from the table's first DDL, through a booted kernel, with the object's
 * own key: one person holds a position once in each business unit, and at most
 * once without one.
 *
 * Real `ObjectKernel`, real `ObjectQLPlugin` (its built-in protocol assembly,
 * which arms metadata-protocol's migrations) over a real in-memory SQLite
 * driver, and the shipped {@link SysUserPosition}: read from the object, not
 * restated. A fixture plugin ordered after `ObjectQLPlugin` writes assignments
 * from its own `start()`, before `kernel:ready`, through the driver's own
 * connection, so no hook decides the answer: the physical indexes do.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, OBJECTQL_SCHEMA_SYNCED_HOOK, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver, buildIndexName } from '@objectstack/driver-sql';
import {
  USER_POSITION_OLD_KEY_INDEX_NAME,
  USER_POSITION_UNITLESS_INDEX_COLUMNS,
  USER_POSITION_UNITLESS_INDEX_NAME,
} from '@objectstack/metadata-protocol';
import { SysUserPosition } from './objects/sys-user-position.object.js';

const ASSIGNMENTS = 'sys_user_position';

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function assignmentObjectPlugin(): Plugin {
  return {
    name: 'test.assignment-object',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.assignment-object',
        namespace: 'sys',
        version: '1.0.0',
        type: 'plugin',
        name: 'Assignment object',
        objects: [SysUserPosition],
      });
    },
  };
}

type Outcome = 'ok' | 'refused';

/** The assignments of one position to one person the early writer lands, in order, by unit. */
const WRITES: ReadonlyArray<{ id: string; unit: string | null }> = [
  { id: 'a1', unit: null },
  { id: 'a2', unit: null },
  { id: 'a3', unit: 'bu_east' },
  { id: 'a4', unit: 'bu_south' },
  { id: 'a5', unit: 'bu_east' },
];
const EXPECTED: Outcome[] = ['ok', 'refused', 'ok', 'ok', 'refused'];

function earlyAssignmentWriter(seen: { outcomes: Outcome[]; afterReady?: boolean; ctx?: PluginContext }): Plugin {
  let ready = false;
  return {
    name: 'test.early-assignment-writer',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql', 'test.assignment-object'],
    async init(ctx: PluginContext) {
      seen.ctx = ctx;
      ctx.hook('kernel:ready', async () => {
        ready = true;
      });
    },
    async start(ctx: PluginContext) {
      seen.afterReady = ready;
      const ql = ctx.getService<ObjectQL>('objectql');
      const knex = (ql as any).getDriver(ASSIGNMENTS).knex;
      for (const { id, unit } of WRITES) {
        try {
          await knex(ASSIGNMENTS).insert({ id, organization_id: 'org_1', user_id: 'u1', position: 'manager', business_unit_id: unit });
          seen.outcomes.push('ok');
        } catch {
          seen.outcomes.push('refused');
        }
      }
    },
  };
}

let kernel: ObjectKernel | undefined;
afterEach(async () => {
  try {
    await kernel?.shutdown();
  } catch {
    /* a refused boot leaves the kernel stopped */
  }
  kernel = undefined;
});

async function boot(bootPhaseHooks: boolean) {
  const seen: { outcomes: Outcome[]; afterReady?: boolean; ctx?: PluginContext } = { outcomes: [] };
  kernel = new ObjectKernel({ logger: { level: 'silent' }, bootPhaseHooks });
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(assignmentObjectPlugin());
  await kernel.use(earlyAssignmentWriter(seen));
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const knex = (ql as any).getDriver(ASSIGNMENTS).knex;
  const readIndexNames = async (): Promise<string[]> =>
    ((await knex.raw("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?", [ASSIGNMENTS])) as Array<{
      name: string;
    }>).map((i) => i.name);
  return { seen, indexNames: await readIndexNames(), readIndexNames, ql, knex };
}

describe('[#44073] one assignment per person, position and unit, and one without a unit, from schema sync on', () => {
  it.each([[true], [false]])('a fresh database, bootPhaseHooks: %s', async (bootPhaseHooks) => {
    const { seen, indexNames } = await boot(bootPhaseHooks);
    expect(seen.afterReady).toBe(false);
    expect(seen.outcomes).toEqual(EXPECTED);
    expect(indexNames).toContain(USER_POSITION_UNITLESS_INDEX_NAME);
    // A fresh database never carries the old three-column key where the guard has a form.
    expect(indexNames).not.toContain(USER_POSITION_OLD_KEY_INDEX_NAME);
  });

  it('a later pass builds it again after the table lost it', async () => {
    const { seen, readIndexNames, ql, knex } = await boot(true);
    await knex.raw(`DROP INDEX ${USER_POSITION_UNITLESS_INDEX_NAME}`);
    expect(await readIndexNames()).not.toContain(USER_POSITION_UNITLESS_INDEX_NAME);
    await seen.ctx!.trigger(OBJECTQL_SCHEMA_SYNCED_HOOK, ql);
    expect(await readIndexNames()).toContain(USER_POSITION_UNITLESS_INDEX_NAME);
  });
});

describe('[#44073] the names metadata-protocol spells as literals, pinned against their owners', () => {
  it('the old key is the name driver-sql generates for the key this object declared before', () => {
    expect(USER_POSITION_OLD_KEY_INDEX_NAME).toBe(buildIndexName(ASSIGNMENTS, [...USER_POSITION_UNITLESS_INDEX_COLUMNS], true));
  });

  it('the guard key is the object key minus the unit, in the object key’s order', () => {
    const unique = (SysUserPosition.indexes ?? []).filter((i: any) => i.unique);
    expect(unique.map((i: any) => i.fields)).toEqual([['user_id', 'position', 'business_unit_id', 'organization_id']]);
    expect([...USER_POSITION_UNITLESS_INDEX_COLUMNS]).toEqual(unique[0]!.fields.filter((f: string) => f !== 'business_unit_id'));
  });
});
