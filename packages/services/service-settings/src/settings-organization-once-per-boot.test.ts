// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every settings read that names no organization asks which organization it
 * acts in. During a boot that is one question asked many times, each a
 * database round trip a hosted environment's visitor waits for, so the plugin
 * reads it once per boot (`default-organization-boot-memo.ts` in
 * `@objectstack/core`). Real kernel, real engine, reads counted at the driver.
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
  const select = (object: string, ast: any) => {
    reads.push(object);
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
  return { driver, organizationReads: () => reads.filter((object) => object === 'sys_organization').length };
}

type Reads = () => number;

async function boot(during: (settings: SettingsService, organizationReads: Reads, engine: ObjectQL) => Promise<void>) {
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
      ctx.hook('kernel:bootstrapped', () => during(ctx.getService<SettingsService>('settings'), db.organizationReads, engine));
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
