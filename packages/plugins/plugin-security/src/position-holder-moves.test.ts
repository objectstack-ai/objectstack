// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44074] The holders a rename moved, recorded while a save runs and moved
 * back by the undo of that save: exactly the rows the save moved, and none
 * that changed since. Measured on a real `ObjectQL` engine over a real SQL
 * driver, with the real carry doing the moves.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { bindSecurityCatalogReader, positionHolderMoveRecorderOf, type SecurityCatalogEntry } from '@objectstack/core';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { bindHeldCatalogNameReaders } from './held-catalog-name.js';
import { positionHolderMoveRecorder } from './position-holder-moves.js';
import { carryRenamedPositionHolders } from './position-renamed-holder-carry.js';

const SYSTEM_CTX = { isSystem: true } as const;
const OLD = 'sales_rep';
const NEW = 'crm_sales_rep';

/** No position stands under any name. */
const nobody = async () => false;

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()?.destroy().catch(() => undefined);
});

async function boot(...held: Array<[id: string, position: string]>): Promise<ObjectQL> {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.position-holder-moves', name: 'Position holder moves', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [SysUserPosition, SysMetadataActivation],
  } as any);
  await engine.syncSchemas();
  for (const [id, position] of held) {
    await engine.insert('sys_user_position', { id, user_id: `user_${id}`, position, organization_id: 'org_a', reason: 'hired' }, { context: SYSTEM_CTX });
  }
  return engine;
}

/** The carry a published position with `renamedFrom` runs. */
const carry = (engine: ObjectQL, to = NEW, from = OLD) => carryRenamedPositionHolders(engine as any, {
  catalog: { list: async () => [{ type: 'position', name: to, source: 'registry', packageId: 'com.acme.crm', definition: { name: to, renamedFrom: [from] } } as SecurityCatalogEntry] },
} as any);

const rows = async (engine: ObjectQL) => (await engine.find('sys_user_position', { where: {}, context: SYSTEM_CTX })) as Array<Record<string, unknown>>;
const positions = async (engine: ObjectQL) => Object.fromEntries((await rows(engine)).map((row) => [String(row.id), row.position]));

describe('the holders a save moved', () => {
  it('go back to the name they had, and no other holder of either name is touched', async () => {
    const engine = await boot(['a', OLD], ['b', OLD], ['c', 'auditor']);
    const recorder = positionHolderMoveRecorder(engine as any, nobody)(NEW);
    await carry(engine);
    const moved = await recorder.stop();
    expect([moved.count, moved.from, await moved.returnable()]).toEqual([2, [OLD], 2]);
    // Given the new position after the save: not one the save moved.
    await engine.insert('sys_user_position', { id: 'd', user_id: 'user_d', position: NEW, organization_id: 'org_a' }, { context: SYSTEM_CTX });

    expect(await moved.moveBack()).toEqual({ stayed: 0 });
    expect(await positions(engine)).toEqual({ a: OLD, b: OLD, c: 'auditor', d: NEW });
    expect((await rows(engine)).find((row) => row.id === 'a')).toMatchObject({ user_id: 'user_a', reason: 'hired' });
  });

  it('stay when somebody changed or removed them since, and are counted', async () => {
    const engine = await boot(['a', OLD], ['b', OLD], ['c', OLD], ['d', OLD]);
    const recorder = positionHolderMoveRecorder(engine as any, nobody)(NEW);
    await carry(engine);
    const moved = await recorder.stop();
    await engine.update('sys_user_position', { id: 'b', reason: 'renewed' }, { context: SYSTEM_CTX } as any);
    await engine.update('sys_user_position', { id: 'c', position: 'auditor' }, { context: SYSTEM_CTX } as any);
    await engine.delete('sys_user_position', { where: { id: 'd' }, context: SYSTEM_CTX } as any);

    expect(await moved.returnable()).toBe(1);
    expect(await moved.moveBack()).toEqual({ stayed: 3 });
    expect(await positions(engine)).toEqual({ a: OLD, b: NEW, c: 'auditor' });
  });

  it('that somebody re-points right before its write is left where they put it, and counted', async () => {
    const engine = await boot(['a', OLD], ['b', OLD], ['c', OLD]);
    const recorder = positionHolderMoveRecorder(engine as any, nobody)(NEW);
    await carry(engine);
    const moved = await recorder.stop();
    const update = engine.update.bind(engine);
    // All rows are compared before the first is written: both of these change after that.
    engine.update = (async (object: string, data: any, options: any) => {
      engine.update = update;
      await update(object, { id: 'b', position: 'auditor' }, { context: SYSTEM_CTX } as any);
      await engine.delete(object, { where: { id: 'c' }, context: SYSTEM_CTX } as any);
      return update(object, data, options);
    }) as typeof engine.update;
    // Changed since, as if the comparison had seen it: no fault to report.
    expect(await moved.moveBack()).toEqual({ stayed: 2 });
    expect(await positions(engine)).toEqual({ a: OLD, b: 'auditor' });
  });

  it('that cannot be written back are counted with the cause, and the others still go', async () => {
    const engine = await boot(['a', OLD], ['b', OLD]);
    const recorder = positionHolderMoveRecorder(engine as any, nobody)(NEW);
    await carry(engine);
    const moved = await recorder.stop();
    const update = engine.update.bind(engine);
    engine.update = (async (object: string, data: any, options: any) => {
      if (data.id === 'a') throw new Error('disk full');
      return update(object, data, options);
    }) as typeof engine.update;
    expect(await moved.moveBack()).toEqual({ stayed: 1, error: expect.objectContaining({ message: 'disk full' }) });
    expect(await positions(engine)).toEqual({ a: NEW, b: OLD });
  });

  it('are recorded for the saved position alone, and only while the recorder runs', async () => {
    const engine = await boot(['a', OLD], ['b', 'clerk']);
    const recorder = positionHolderMoveRecorder(engine as any, nobody)(NEW);
    await carry(engine, 'crm_clerk', 'clerk');
    const none = await recorder.stop();
    expect([none.count, none.from, await none.returnable(), await none.moveBack()]).toEqual([0, [], 0, { stayed: 0 }]);
    await carry(engine);
    expect(none.count).toBe(0);
    expect(await positions(engine)).toEqual({ a: NEW, b: 'crm_clerk' });
  });

  it('are recorded through the engine the plugin binds its holder counts to', async () => {
    const engine = await boot(['a', OLD]);
    expect(positionHolderMoveRecorderOf(engine)).toBeUndefined();
    bindHeldCatalogNameReaders(engine as any, { catalog: { list: async () => [] } } as any);
    const recorder = positionHolderMoveRecorderOf(engine)!(NEW);
    await carry(engine);
    expect((await recorder.stop()).count).toBe(1);
  });

  describe('the undo leaves the holders where they are when the old name is in use again', () => {
    /** The recorder as the plugin binds it, over a catalog that serves `served`. */
    const bound = async (engine: ObjectQL, served: () => Promise<SecurityCatalogEntry[]>) => {
      bindSecurityCatalogReader(engine, { list: served } as any);
      bindHeldCatalogNameReaders(engine as any);
      const recorder = positionHolderMoveRecorderOf(engine)!(NEW);
      await carry(engine);
      await carry(engine, NEW, 'clerk');
      return recorder.stop();
    };
    const entry = (name: string, packageId?: string) => ({ type: 'position', name, source: 'registry', definition: { name }, ...(packageId ? { packageId } : {}) }) as SecurityCatalogEntry;

    it.each([
      ['held by the environment', undefined],
      ['held by a package', 'com.acme.other'],
    ])('%s; the holders of another old name still go back', async (_who, packageId) => {
      const engine = await boot(['a', OLD], ['b', OLD], ['c', 'clerk']);
      const moved = await bound(engine, async () => [entry(NEW), entry(OLD, packageId)]);
      expect(await moved.returnable()).toBe(1);
      expect(await moved.moveBack()).toEqual({ stayed: 2, inUse: [OLD] });
      expect(await positions(engine)).toEqual({ a: NEW, b: NEW, c: 'clerk' });
    });

    it('held by a package that is switched off', async () => {
      const engine = await boot(['a', OLD]);
      const moved = await bound(engine, async () => [entry(NEW)]);
      engine.registry.installPackage({ id: 'com.acme.off', name: 'Off', version: '1.0.0', type: 'app' } as any, 'marketplace');
      engine.registry.registerItem('position', { name: OLD, label: 'Off' }, 'name', 'com.acme.off');
      engine.registry.disablePackage('com.acme.off');
      expect(await moved.moveBack()).toEqual({ stayed: 1, inUse: [OLD] });
      expect(await positions(engine)).toEqual({ a: NEW });
    });

    it('in use only since the count: it is asked again right before the write', async () => {
      const engine = await boot(['a', OLD]);
      const served = [entry(NEW)];
      const moved = await bound(engine, async () => served);
      expect(await moved.returnable()).toBe(1);
      served.push(entry(OLD));
      expect(await moved.moveBack()).toEqual({ stayed: 1, inUse: [OLD] });
      expect(await positions(engine)).toEqual({ a: NEW });
    });

    it('or when that cannot be read, and the cause is answered', async () => {
      const engine = await boot(['a', OLD]);
      const moved = await bound(engine, async () => { throw new Error('catalog is down'); });
      expect(await moved.moveBack()).toEqual({ stayed: 1, error: expect.objectContaining({ message: 'catalog is down' }) });
      expect(await positions(engine)).toEqual({ a: NEW });
    });
  });
});
