// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the boot's schema sync tells the plugins that provision their own
 * system tables at `kernel:ready` (`schema-sync-coverage.ts`): yes only where
 * asking the driver again would change nothing. Every "no" below is a table
 * the plugin must still provision, so a wrong "yes" is a table or column that
 * is never created.
 */

import { describe, it, expect } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';
import { SCHEMA_SYNC_COVERS_ENGINE_KEY } from './schema-sync-coverage.js';

const silent = { debug() {}, info() {}, warn() {}, error() {}, child() { return silent; } } as any;

const NOTE = { name: 'note', label: 'Note', fields: { body: { type: 'text' } } } as unknown as ServiceObject;
const TASK = { name: 'task', label: 'Task', fields: { title: { type: 'text' } } } as unknown as ServiceObject;

interface DriverOptions {
  name?: string;
  batch?: 'ok' | 'refused';
  /** Objects whose own `syncSchema` the driver refuses; read at each call. */
  refused?: Set<string>;
  deferred?: boolean;
}

function driverDouble({ name = 'default', batch, refused = new Set(), deferred = false }: DriverOptions = {}) {
  return {
    name,
    supports: { batchSchemaSync: batch !== undefined },
    schemaDdlDeferred: deferred,
    async find() { return []; },
    async syncSchema(table: string) { if (refused.has(table)) throw new Error(`refused ${table}`); },
    ...(batch === undefined
      ? {}
      : { async syncSchemasBatch() { if (batch === 'refused') throw new Error('refused the batch'); } }),
  };
}

/** The real plugin over a real engine; `sync()` is one pass of its boot sync. */
async function rig(driver: unknown, options: { skipSchemaSync?: boolean } = {}) {
  const engine = new ObjectQL({ logger: silent });
  const services = new Map<string, unknown>();
  const ctx = {
    logger: silent,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => void services.set(name, service),
    getServices: () => services,
    hook() {},
    async trigger() {},
  } as any;
  const plugin = new ObjectQLPlugin({ ql: engine, registerProtocol: false, ...options } as any);
  await plugin.init(ctx);
  engine.registerDriver(driver as any, true);
  engine.registerObject(NOTE, 'com.test.notes');
  engine.registerObject(TASK, 'com.test.notes');
  return {
    engine,
    sync: () => (plugin as any).installRegisteredSchemas(ctx) as Promise<void>,
    covers: (name: string) => (engine as any)[SCHEMA_SYNC_COVERS_ENGINE_KEY](name) as boolean,
  };
}

describe('schema sync coverage: what ObjectQLPlugin publishes on the engine', () => {
  it('covers nothing before the sync ran, and every synced object after it', async () => {
    const { sync, covers } = await rig(driverDouble());
    expect([covers('note'), covers('task')]).toEqual([false, false]);
    await sync();
    expect([covers('note'), covers('task')]).toEqual([true, true]);
  });

  it('covers a batched sync, and a refused batch that landed object by object', async () => {
    for (const batch of ['ok', 'refused'] as const) {
      const { sync, covers } = await rig(driverDouble({ batch }));
      await sync();
      expect([covers('note'), covers('task')], batch).toEqual([true, true]);
    }
  });

  it('does not cover an object the driver refused, also when an earlier pass had synced it', async () => {
    const refused = new Set<string>();
    const { sync, covers } = await rig(driverDouble({ refused }));
    await sync();
    refused.add('note');
    await sync();
    expect([covers('note'), covers('task')]).toEqual([false, true]);
  });

  it('does not cover an object registered after the sync', async () => {
    const { engine, sync, covers } = await rig(driverDouble());
    await sync();
    engine.registerObject({ ...NOTE, name: 'late' } as ServiceObject, 'com.test.late');
    expect([covers('late'), covers('note')]).toEqual([false, true]);
  });

  it('does not cover an object whose definition changed after the sync', async () => {
    const { engine, sync, covers } = await rig(driverDouble());
    await sync();
    engine.registry.registerObject(
      { name: 'note', fields: { extra: { type: 'text' } } } as unknown as ServiceObject, 'com.test.ext', undefined, 'extend',
    );
    expect([covers('note'), covers('task')]).toEqual([false, true]);
  });

  it('still covers an object after the registry dropped its cached folds', async () => {
    const { engine, sync, covers } = await rig(driverDouble());
    await sync();
    const before = engine.registry.getStorageObject('note');
    engine.registry.invalidateAll();
    // Control: the read after it is a different body, so identity would answer no.
    expect(engine.registry.getStorageObject('note')).not.toBe(before);
    expect(covers('note')).toBe(true);
  });

  it('does not cover an object another driver now serves', async () => {
    const { engine, sync, covers } = await rig(driverDouble());
    await sync();
    engine.registerDriver(driverDouble({ name: 'other' }) as any);
    engine.setDatasourceMapping([{ objectPattern: 'note', datasource: 'other' }] as any);
    // Control: the mapping did move it.
    expect((engine.getDriverForObject('note') as { name?: string }).name).toBe('other');
    expect([covers('note'), covers('task')]).toEqual([false, true]);
  });

  it('covers nothing while the driver holds its DDL back, nor on a skipSchemaSync boot', async () => {
    const deferred = await rig(driverDouble({ deferred: true }));
    await deferred.sync();
    expect(deferred.covers('note')).toBe(false);

    const skipped = await rig(driverDouble(), { skipSchemaSync: true });
    await skipped.sync();
    expect(skipped.covers('note')).toBe(false);
  });
});
