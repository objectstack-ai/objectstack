// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43841] The answer `ObjectQLPlugin` publishes on its engine for the boot
// provisioning loops of plugin-audit and service-messaging: whether its own
// schema sync already ran an object's DDL. A wrong `true` leaves a table or a
// column uncreated, so every way the record can go out of date is pinned beside
// the case it exists for.

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';

const invoice = () =>
  ({ name: 'invoice', label: 'Invoice', fields: { title: { type: 'text' } } }) as any;

function makeDriver(name = 'default', opts: { batch?: boolean } = {}) {
  const driver = {
    name,
    supports: { batchSchemaSync: opts.batch === true },
    refuse: false,
    schemaDdlDeferred: false,
    async syncSchema() { if (driver.refuse) throw new Error('disk I/O error'); },
    async syncSchemasBatch() { if (driver.refuse) throw new Error('disk I/O error'); },
    async find() { return []; },
  };
  return driver;
}

async function makeRig(driver = makeDriver(), pluginOptions: Record<string, unknown> = {}) {
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const engine = new ObjectQL({ logger } as any);
  engine.registerDriver(driver as any, true);
  engine.registerObject(invoice(), 'pkg_a');
  const plugin = new ObjectQLPlugin({ ql: engine, registerProtocol: false, skipSchemaSync: false, ...pluginOptions });
  const ctx = {
    logger,
    registerService() {},
    getService() { return undefined; },
    hook() {},
    async trigger() {},
  } as any;
  await plugin.init(ctx);
  return {
    engine,
    driver,
    sync: () => (plugin as any).installRegisteredSchemas(ctx) as Promise<void>,
    covers: (name = 'invoice') => (engine as any).schemaSyncCovers(name) as boolean,
  };
}

describe('ObjectQLPlugin publishes which objects its schema sync covered (#43841)', () => {
  it.each([{ batch: true }, { batch: false }])('covers an object once its DDL succeeded (batch: $batch)', async (opts) => {
    const { sync, covers } = await makeRig(makeDriver('default', opts));
    expect(covers()).toBe(false);
    await sync();
    expect(covers()).toBe(true);
    expect(covers('never_registered')).toBe(false);
  });

  it('still covers an unchanged object whose merged definition the registry rebuilt', async () => {
    const { engine, sync, covers } = await makeRig();
    await sync();
    const before = engine.registry.getStorageObject('invoice');
    engine.registry.invalidateAll();
    // The rebuild is real, so identity alone would have answered `false`.
    expect(engine.registry.getStorageObject('invoice')).not.toBe(before);
    expect(covers()).toBe(true);
  });

  it('does not cover an object registered after the pass, nor one extended after it, until the next pass', async () => {
    const { engine, sync, covers } = await makeRig();
    await sync();

    engine.registerObject({ ...invoice(), name: 'late_object' }, 'pkg_a');
    expect(covers('late_object')).toBe(false);

    engine.registry.registerObject({ name: 'invoice', fields: { added: { type: 'text' } } } as any, 'pkg_b', undefined, 'extend');
    expect(Object.keys(engine.registry.getStorageObject('invoice')!.fields)).toContain('added');
    expect(covers()).toBe(false);

    await sync();
    expect(covers()).toBe(true);
    expect(covers('late_object')).toBe(true);
  });

  it('does not cover an object that now resolves to another driver', async () => {
    const { engine, sync, covers } = await makeRig();
    await sync();
    const elsewhere = makeDriver('elsewhere');
    engine.getDriverForObject = () => elsewhere as any;
    expect(covers()).toBe(false);
  });

  it.each([{ batch: true }, { batch: false }])('does not cover an object whose latest DDL failed (batch: $batch)', async (opts) => {
    const { driver, sync, covers } = await makeRig(makeDriver('default', opts));
    await sync();
    expect(covers()).toBe(true);
    driver.refuse = true;
    await sync();
    expect(covers()).toBe(false);
  });

  it('covers nothing while the driver holds its DDL back, and nothing on a skipSchemaSync boot', async () => {
    const deferred = await makeRig();
    deferred.driver.schemaDdlDeferred = true;
    await deferred.sync();
    expect(deferred.covers()).toBe(false);

    const skipped = await makeRig(makeDriver(), { skipSchemaSync: true });
    await skipped.sync();
    expect(skipped.covers()).toBe(false);
  });
});
