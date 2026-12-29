// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every settings read that names no organization asks which organization it
 * acts in. During a boot that is one question asked many times, each a
 * database round trip a hosted environment's visitor waits for, so the plugin
 * reads it once per boot (`default-organization-boot-memo.ts` in
 * `@objectstack/core`). [#46671] It reads the stored rows of every namespace once
 * as well. Real kernel, real engine, reads counted at the driver.
 */

import { describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQL, applyDriverQueryInMemory } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysPlatformSetting, SysSecret, SysSetting } from '@objectstack/platform-objects/system';
import { SettingsServicePlugin } from './settings-service-plugin.js';
import type { SettingsService } from './settings-service.js';
import { localizationSettingsManifest } from './manifests/localization.manifest.js';

type Row = Record<string, unknown>;

function database() {
  const tables = new Map<string, Row[]>([['sys_organization', [{ id: 'org_1', name: 'One', slug: 'default' }]]]);
  const reads: string[] = [];
  let rows = 0;
  const select = (object: string, ast: any) => {
    reads.push(object);
    // The home-currency record's own rows are read by its own policy, never kept.
    if (/^sys_(platform_)?setting$/.test(object) && !String(ast?.where?.namespace ?? '').startsWith('internal:')) rows += 1;
    return applyDriverQueryInMemory(tables.get(object) ?? [], { where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset })
      .map((row) => ({ ...row }));
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) { return select(object, ast); },
    async findOne(object: string, ast: any) { return select(object, { ...ast, limit: 1 })[0] ?? null; },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async create(object: string, data: Row) {
      const row = { id: `row_${(tables.get(object) ?? []).length + 1}`, ...data };
      tables.set(object, [...(tables.get(object) ?? []), row]);
      return { ...row };
    },
    async updateMany(object: string, _ast: any, data: Row) {
      const rows = (tables.get(object) ?? []).map((row) => ({ ...row, ...data }));
      tables.set(object, rows);
      return rows.length;
    },
    async syncSchema() {}, async dropTable() {},
    async beginTransaction() { return {}; }, async commit() {}, async rollback() {},
  };
  const rowReads = () => rows;
  return { driver, tables, rowReads, organizationReads: () => reads.filter((object) => object === 'sys_organization').length };
}

type Reads = () => number;

async function boot(during: (settings: SettingsService, organizationReads: Reads, engine: ObjectQL, db: ReturnType<typeof database>) => Promise<void>) {
  const db = database();
  const engine = new ObjectQL();
  const enginePlugin: Plugin = {
    name: 'com.objectstack.engine.objectql', version: '0.0.0',
    async init(ctx: PluginContext) {
      engine.registerDriver(db.driver, true);
      await engine.init();
      for (const o of [SysOrganization, SysSetting, SysPlatformSetting, SysSecret]) engine.registry.registerObject(o as any, 'test');
      ctx.registerService('objectql', engine);
    },
  };
  const reader: Plugin = {
    name: 'test.reader', version: '0.0.0',
    async init() {},
    async start(ctx: PluginContext) {
      ctx.hook('kernel:bootstrapped', () => during(ctx.getService<SettingsService>('settings'), db.organizationReads, engine, db));
    },
  };
  const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true, logger: { level: 'silent' } } as never);
  await kernel.use(enginePlugin);
  await kernel.use(new SettingsServicePlugin({ registerRoutes: false, env: {}, manifests: [localizationSettingsManifest] as never, actionHandlers: {} }));
  await kernel.use(reader);
  await kernel.bootstrap();
  return { ...db, kernel, settings: kernel.getService('settings') as SettingsService };
}

describe('settings read their organization once per boot', () => {
  it('a second read in the boot does not ask again, and a read after the boot does', async () => {
    let first = -1;
    let later = -1;
    const booted = await boot(async (settings, organizationReads) => {
      await settings.getNamespace('localization');
      first = organizationReads();
      await settings.getNamespace('localization');
      await settings.getNamespace('localization');
      later = organizationReads();
    });
    // Control: the first read did ask, so an unchanged count is an answer kept.
    expect(first).toBeGreaterThan(0);
    expect(later).toBe(first);

    await booted.settings.getNamespace('localization');
    expect(booted.organizationReads()).toBeGreaterThan(later);
    await booted.kernel.shutdown();
  });

  it('a second organization created during the boot is seen by the next read', async () => {
    let before = -1;
    let after = -1;
    const booted = await boot(async (settings, organizationReads, engine) => {
      await settings.getNamespace('localization');
      await engine.insert('sys_organization', { id: 'org_2', name: 'Two', slug: 'two' }, { context: { isSystem: true } } as never);
      before = organizationReads();
      await settings.getNamespace('localization');
      after = organizationReads();
    });
    expect(after).toBeGreaterThan(before);
    await booted.kernel.shutdown();
  });

  it('an update of every organization, with no predicate, is seen by the next read', async () => {
    let before = -1;
    let after = -1;
    const booted = await boot(async (settings, organizationReads, engine) => {
      await settings.getNamespace('localization');
      await engine.update('sys_organization', { name: 'Renamed' }, { multi: true, context: { isSystem: true } } as never);
      before = organizationReads();
      await settings.getNamespace('localization');
      after = organizationReads();
    });
    expect(after).toBeGreaterThan(before);
    await booted.kernel.shutdown();
  });
});

describe('[#46671] a boot reads the stored settings rows once', () => {
  const inForce = async (settings: SettingsService, key: string) => (await settings.get('localization', key)).value;

  it('one read of each table answers every namespace read, and a read after the boot asks again', async () => {
    const seen: number[] = [];
    const values: unknown[] = [];
    const booted = await boot(async (settings, _reads, engine, db) => {
      const system = { context: { isSystem: true } } as never;
      await engine.insert('sys_platform_setting', { namespace: 'localization', key: 'locale', value: 'de-DE' }, system);
      await engine.insert('sys_platform_setting', { namespace: 'other', key: 'timezone', value: 'Mars/Olympus' }, system);
      await engine.insert('sys_setting', { namespace: 'localization', key: 'timezone', scope: 'tenant', organization_id: 'org_1', value: 'Asia/Tokyo' }, system);
      await engine.insert('sys_setting', { namespace: 'localization', key: 'timezone', scope: 'tenant', organization_id: 'org_9', value: 'Europe/Paris' }, system);
      seen.push(db.rowReads());
      values.push(await inForce(settings, 'locale'), await inForce(settings, 'timezone'));
      seen.push(db.rowReads());
      await settings.getNamespace('localization');
      await settings.getNamespace('localization');
      seen.push(db.rowReads());
    });
    expect(values).toEqual(['de-DE', 'Asia/Tokyo']);
    expect(seen[1]! - seen[0]!, 'one per table').toBe(2);
    expect(seen[2]).toBe(seen[1]);
    const after = booted.rowReads();
    expect(await inForce(booted.settings, 'timezone')).toBe('Asia/Tokyo');
    expect(booted.rowReads()).toBeGreaterThan(after);
    await booted.kernel.shutdown();
  });

  it('a write in the boot, here or at a peer, is in the next answer', async () => {
    const values: unknown[] = [];
    let deliver: (message: { payload: unknown }) => void = () => {};
    const booted = await boot(async (settings, _reads, engine, db) => {
      settings.attachSettingsChangePubSub({
        publish: async () => {},
        subscribe: (_channel: string, handler: typeof deliver) => { deliver = handler; return () => {}; },
      } as never, 'node_1');
      values.push(await inForce(settings, 'timezone'));
      await engine.insert('sys_platform_setting', { namespace: 'localization', key: 'timezone', value: 'Asia/Tokyo' }, { context: { isSystem: true } } as never);
      values.push(await inForce(settings, 'timezone'));
      // A peer writes the shared table: no hook of this engine runs, only the signal arrives.
      db.tables.set('sys_platform_setting', [{ id: 'peer', namespace: 'localization', key: 'timezone', value: 'Europe/Paris' }]);
      deliver({ payload: { originNode: 'node_2', namespace: 'localization', key: 'timezone', scope: 'global', action: 'set', at: '' } });
      values.push(await inForce(settings, 'timezone'));
    });
    expect(values.slice(1)).toEqual(['Asia/Tokyo', 'Europe/Paris']);
    expect(values[0]).not.toBe('Asia/Tokyo');
    await booted.kernel.shutdown();
  });

  it('a store with more rows than one read should carry is read by namespace', async () => {
    let value: unknown;
    const booted = await boot(async (settings, _reads, _engine, db) => {
      db.tables.set('sys_platform_setting', [
        ...Array.from({ length: 1001 }, (_, i) => ({ id: `a_${String(i).padStart(4, '0')}`, namespace: 'other', key: `k_${i}`, value: i })),
        { id: 'z', namespace: 'localization', key: 'timezone', value: 'Asia/Tokyo' },
      ]);
      deliverAll(settings);
      value = await inForce(settings, 'timezone');
    });
    expect(value).toBe('Asia/Tokyo');
    await booted.kernel.shutdown();
  });
});

/** Announce every namespace, as a reconnected cluster transport does. */
function deliverAll(settings: SettingsService): void {
  settings.attachSettingsChangePubSub({ publish: async () => {}, subscribe: () => () => {} } as never, 'node_1');
  void settings.resyncSettingsChangePubSub();
}
