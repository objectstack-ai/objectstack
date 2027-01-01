// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write that would make a business unit its own ancestor is REFUSED, on
 * every write shape the engine has: by id, a predicate (bulk) update, a per-id
 * batch in one transaction, a single insert and a batch insert. Self-parent is
 * the one-step case of the same rule.
 *
 * Measured on a REAL engine (ObjectQL + SqlDriver over in-memory SQLite)
 * carrying the SHIPPED `SysBusinessUnit`, with the guard bound the way the
 * sharing plugin binds it, so the hook dispatch, the per-row fan-out, the
 * batch scope and the transaction are the engine's own. The refusal is pinned
 * by its envelope: `VALIDATION_FAILED`, the status every HTTP door derives
 * from it (`resolveThrownHttpError`, 400), and the field it names.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysOrganization } from '@objectstack/platform-objects/identity';
import { resolveThrownHttpError } from '@objectstack/types';
import { bindBusinessUnitParentCycleGuard } from './business-unit-parent-cycle-guard.js';
import { SharingServicePlugin } from './index.js';

const SYS = { isSystem: true, userId: 'usr_admin' } as any;
const ORG = 'org_qa';
const BU = 'sys_business_unit';

const openEngines: ObjectQL[] = [];
afterEach(async () => {
  while (openEngines.length) {
    try { await openEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot(opts: { guard?: boolean } = {}): Promise<ObjectQL> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.connect();
  const engine = new ObjectQL();
  openEngines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const def of [SysOrganization, SysBusinessUnit]) {
    engine.registry.registerObject(def as never, 'platform-objects', 'sys');
  }
  await engine.syncSchemas();
  await engine.insert('sys_organization', { id: ORG, name: 'QA Org', slug: 'qa-org' }, { context: SYS });
  if (opts.guard !== false) bindBusinessUnitParentCycleGuard(engine as never);
  return engine;
}

const unit = (id: string, parent: string | null) =>
  ({ id, name: id, kind: 'department', parent_business_unit_id: parent, organization_id: ORG });

/** A → B → C, read root first: bu_a (root) ← bu_b ← bu_c; and a second root bu_x. */
async function seedTree(engine: ObjectQL): Promise<void> {
  for (const [id, parent] of [['bu_a', null], ['bu_b', 'bu_a'], ['bu_c', 'bu_b'], ['bu_x', null]] as const) {
    await engine.insert(BU, unit(id, parent), { context: SYS });
  }
}

async function tree(engine: ObjectQL): Promise<Record<string, string | null>> {
  const rows = (await engine.find(BU, { where: {}, context: SYS })) as Array<Record<string, any>>;
  return Object.fromEntries(rows.map((r) => [r.id, r.parent_business_unit_id ?? null]));
}

const setParent = (engine: ObjectQL, id: string, parent: string | null, context: any = SYS) =>
  engine.update(BU, { id, parent_business_unit_id: parent }, { where: { id }, context } as any);

/** The refusal's envelope, as every HTTP door derives it. */
function expectLoopRefusal(err: any): void {
  expect(err).toBeInstanceOf(Error);
  expect(err.code).toBe('VALIDATION_FAILED');
  const answer = resolveThrownHttpError(err);
  expect(answer.status).toBe(400);
  expect(answer.code).toBe('VALIDATION_FAILED');
  expect(err.fields).toEqual([
    expect.objectContaining({ field: 'parent_business_unit_id', code: 'invalid_value' }),
  ]);
}

const SEEDED = { bu_a: null, bu_b: 'bu_a', bu_c: 'bu_b', bu_x: null };

describe('a business unit cannot become its own ancestor (real engine, shipped object)', () => {
  it('by id: a unit set as its own parent is refused, and the tree is unchanged', async () => {
    const engine = await boot();
    await seedTree(engine);

    expectLoopRefusal(await setParent(engine, 'bu_b', 'bu_b').catch((e) => e));
    expect(await tree(engine)).toEqual(SEEDED);
  });

  it('by id: A → B → C, setting A\'s parent to C is refused, and the tree is unchanged', async () => {
    const engine = await boot();
    await seedTree(engine);

    expectLoopRefusal(await setParent(engine, 'bu_a', 'bu_c').catch((e) => e));
    expect(await tree(engine)).toEqual(SEEDED);
  });

  it('by id: a legal re-parent still lands (C under A, then A under X, then B to the top)', async () => {
    const engine = await boot();
    await seedTree(engine);

    await setParent(engine, 'bu_c', 'bu_a');
    await setParent(engine, 'bu_a', 'bu_x');
    await setParent(engine, 'bu_b', null);
    expect(await tree(engine)).toEqual({ bu_a: 'bu_x', bu_b: null, bu_c: 'bu_a', bu_x: null });
  });

  it('by id: a patch that leaves the parent as stored is not judged, so a unit in a stored loop can still be renamed', async () => {
    const engine = await boot({ guard: false });
    await seedTree(engine);
    // A loop written before the guard existed: A ↔ B.
    await setParent(engine, 'bu_a', 'bu_b');
    bindBusinessUnitParentCycleGuard(engine as never);

    await engine.update(BU, { id: 'bu_a', name: 'Renamed', parent_business_unit_id: 'bu_b' }, { where: { id: 'bu_a' }, context: SYS } as any);
    const rows = (await engine.find(BU, { where: { id: 'bu_a' }, context: SYS })) as any[];
    expect(rows[0].name).toBe('Renamed');
    // …and the loop can be broken by moving a unit out of it.
    await setParent(engine, 'bu_a', 'bu_x');
    expect((await tree(engine)).bu_a).toBe('bu_x');
  });

  it('by id: a stored loop ABOVE the chosen parent ends the walk; the write does not close it and lands', async () => {
    const engine = await boot({ guard: false });
    await seedTree(engine);
    await setParent(engine, 'bu_a', 'bu_b'); // A ↔ B, stored
    bindBusinessUnitParentCycleGuard(engine as never);

    await setParent(engine, 'bu_x', 'bu_c');
    expect((await tree(engine)).bu_x).toBe('bu_c');
  });

  it('bulk (predicate update): one parent for every matched unit is refused when it sits below one of them, and nothing is written', async () => {
    const engine = await boot();
    await seedTree(engine);

    const err = await engine
      .update(BU, { parent_business_unit_id: 'bu_c' }, { where: { id: { $in: ['bu_a', 'bu_x'] } }, multi: true, context: SYS } as any)
      .catch((e) => e);
    expectLoopRefusal(err);
    expect(await tree(engine)).toEqual(SEEDED);
  });

  it('bulk (predicate update): a matched unit named as the shared parent is refused (self-parent in a batch)', async () => {
    const engine = await boot();
    await seedTree(engine);

    const err = await engine
      .update(BU, { parent_business_unit_id: 'bu_x' }, { where: { id: { $in: ['bu_c', 'bu_x'] } }, multi: true, context: SYS } as any)
      .catch((e) => e);
    expectLoopRefusal(err);
    expect(await tree(engine)).toEqual(SEEDED);
  });

  it('bulk (predicate update): a legal shared parent lands on every matched unit', async () => {
    const engine = await boot();
    await seedTree(engine);

    await engine.update(BU, { parent_business_unit_id: 'bu_x' }, { where: { id: { $in: ['bu_b', 'bu_c'] } }, multi: true, context: SYS } as any);
    expect(await tree(engine)).toEqual({ bu_a: null, bu_b: 'bu_x', bu_c: 'bu_x', bu_x: null });
  });

  it('batch of by-id moves in one transaction: judged per row in the order written; the order that passes through a loop is refused and rolled back', async () => {
    const engine = await boot();
    await seedTree(engine);

    // Swap A and B: B to the top first, then A under B — no step is a loop.
    await engine.transaction(async (trx: any) => {
      await setParent(engine, 'bu_b', null, trx);
      await setParent(engine, 'bu_a', 'bu_b', trx);
    }, SYS);
    expect(await tree(engine)).toEqual({ bu_a: 'bu_b', bu_b: null, bu_c: 'bu_b', bu_x: null });

    // The same swap back, written in the order whose first step closes a loop
    // (B under A while A is still under B): refused at that row, whole batch undone.
    const err = await engine.transaction(async (trx: any) => {
      await setParent(engine, 'bu_b', 'bu_a', trx);
      await setParent(engine, 'bu_a', null, trx);
    }, SYS).catch((e: unknown) => e);
    expectLoopRefusal(err);
    expect(await tree(engine)).toEqual({ bu_a: 'bu_b', bu_b: null, bu_c: 'bu_b', bu_x: null });
  });

  it('insert: a new unit naming its own id as parent is refused', async () => {
    const engine = await boot();
    await seedTree(engine);

    expectLoopRefusal(await engine.insert(BU, unit('bu_new', 'bu_new'), { context: SYS }).catch((e) => e));
    expect(await tree(engine)).toEqual(SEEDED);
  });

  it('batch insert: new units naming each other as parents are refused, and none is written', async () => {
    const engine = await boot();
    await seedTree(engine);

    const err = await engine.insert(BU, [unit('bu_p', 'bu_q'), unit('bu_q', 'bu_p')], { context: SYS }).catch((e) => e);
    expectLoopRefusal(err);
    expect(await tree(engine)).toEqual(SEEDED);
  });

  it('batch insert: a new subtree written parent first lands', async () => {
    const engine = await boot();
    await seedTree(engine);

    await engine.insert(BU, [unit('bu_p', 'bu_x'), unit('bu_q', 'bu_p')], { context: SYS });
    expect(await tree(engine)).toEqual({ ...SEEDED, bu_p: 'bu_x', bu_q: 'bu_p' });
  });

  it('by id: a parent id sent as a JSON number is judged as its string form, so a loop it closes is refused', async () => {
    const engine = await boot();
    // Numeric-looking unit ids, as a caller-supplied id may be: '1' (root) ← '123'.
    await engine.insert(BU, unit('1', null), { context: SYS });
    await engine.insert(BU, unit('123', '1'), { context: SYS });

    expectLoopRefusal(await setParent(engine, '1', 123 as never).catch((e) => e));
    expect(await tree(engine)).toEqual({ '1': null, '123': '1' });
  });

  it('by id: a parent value that is neither an id string nor a finite number cannot be judged, so it is refused', async () => {
    const engine = await boot();
    await seedTree(engine);

    for (const value of [{ id: 'bu_c' }, true, ['bu_c'], Number.NaN]) {
      expectLoopRefusal(await setParent(engine, 'bu_a', value as never).catch((e) => e));
    }
    // An insert that names no id meets the same refusal.
    const noId = { name: 'bu_new', kind: 'department', organization_id: ORG, parent_business_unit_id: { id: 'bu_a' } };
    expectLoopRefusal(await engine.insert(BU, noId, { context: SYS }).catch((e) => e));
    expect(await tree(engine)).toEqual(SEEDED);
  });
});

describe('the sharing plugin binds the guard on the table it registers (composed boot)', () => {
  let kernel: ObjectKernel | undefined;
  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* already stopped */ }
    kernel = undefined;
  });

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

  it('a self-parent write through the booted engine is refused; a legal parent lands', async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    const engine = kernel.getService<ObjectQL>('objectql');

    await engine.insert(BU, { id: 'bu_root', name: 'Root', kind: 'company', organization_id: ORG }, { context: SYS });
    await engine.insert(BU, { id: 'bu_leaf', name: 'Leaf', kind: 'department', parent_business_unit_id: 'bu_root', organization_id: ORG }, { context: SYS });
    expectLoopRefusal(await setParent(engine, 'bu_root', 'bu_leaf').catch((e) => e));
    expect(await tree(engine)).toEqual({ bu_root: null, bu_leaf: 'bu_root' });
  });

  it('a loop written while the plugins start, as seed data is, is refused with the same sentence', async () => {
    let refused: unknown;
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.use({
      name: 'test.seed', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      async init() {},
      async start(ctx: PluginContext) {
        const engine = ctx.getService<ObjectQL>('objectql');
        // As the seed loader writes two rows that name each other: the first without its parent, which it gets last.
        await engine.insert(BU, unit('bu_a', null), { context: SYS });
        await engine.insert(BU, unit('bu_b', 'bu_a'), { context: SYS });
        refused = await setParent(engine, 'bu_a', 'bu_b').catch((e) => e);
      },
    } as Plugin);
    await kernel.bootstrap();

    expectLoopRefusal(refused);
    expect((refused as Error).message).toContain("Business unit 'bu_b' sits below 'bu_a'");
    expect(await tree(kernel.getService<ObjectQL>('objectql'))).toEqual({ bu_a: null, bu_b: 'bu_a' });
  });
});
