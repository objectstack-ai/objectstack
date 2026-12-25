// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45050] A row an app seeds at boot carries the organization's own day.
 *
 * `AppPlugin.start()` loads an app's seed, and the settings service used to get
 * its database only at `kernel:ready`. A hook on a seeded row therefore read the
 * declared defaults: `ctx.timezone` was UTC and `ctx.text` spoke the default
 * language, whatever Settings said, and the row stored the wrong day. A
 * `today()` in a field default did the same. The settings plugin now binds its
 * database in its own `start()`, and `AppPlugin` declares that it starts after.
 *
 * A real kernel on a SQLite file, booted twice: the first boot saves the zone and
 * the language, the second seeds. The clock stands at 10:30 UTC, where the zones
 * east and west of UTC used here are both on another day than UTC. The yardstick
 * is a row added by hand once the second boot is up, through the same hook.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { I18nServicePlugin } from '@objectstack/service-i18n';
import { InMemoryCryptoProvider, SettingsServicePlugin, type SettingsService } from '@objectstack/service-settings';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
// The app plugin imports it while it starts; loaded here, outside any case's clock.
import '@objectstack/metadata';

const NOW = '2026-06-15T10:30:00Z';
const UTC_DAY = '2026-06-15';
const SYS = { context: { isSystem: true } } as const;

const text = (label: string) => ({ type: 'text', label });
const VISIT = {
  name: 'zz_visit',
  label: 'Visit',
  fields: {
    name: text('Name'),
    zone: text('Zone'),
    day: text('Day'),
    greeting: text('Greeting'),
    handler_zone: text('Handler zone'),
    default_day: { ...text('Default day'), defaultValue: { dialect: 'cel', source: 'isoDate(today())' } },
  },
};
const HOOKS = [
  {
    name: 'zz_stamp',
    object: 'zz_visit',
    events: ['beforeInsert'],
    texts: { hello: { message: 'Hello' } },
    body: {
      language: 'js',
      capabilities: [],
      source: `ctx.input.zone = ctx.timezone;
        ctx.input.day = new Intl.DateTimeFormat('en-CA', { timeZone: ctx.timezone }).format(new Date());
        ctx.input.greeting = await ctx.text('hello');`,
    },
  },
  {
    name: 'zz_stamp_in_code',
    object: 'zz_visit',
    events: ['beforeInsert'],
    handler: async (ctx: { timezone?: string; input: Record<string, unknown> }) => {
      ctx.input.handler_zone = ctx.timezone;
    },
  },
];

const app = (seeded: boolean) => ({
  manifest: { id: 'com.zz.visits', name: 'visits', version: '1.0.0' },
  objects: [VISIT],
  hooks: HOOKS,
  translations: [{ 'zh-CN': { hooks: { zz_stamp: { texts: { hello: { message: 'NIHAO' } } } } } }],
  i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'] },
  data: seeded ? [{ object: 'zz_visit', externalId: 'name', records: [{ name: 'seeded' }] }] : [],
});

const dir = mkdtempSync(join(tmpdir(), 'os-45050-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let kernel: ObjectKernel | undefined;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
});
afterEach(async () => {
  await kernel?.shutdown();
  kernel = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface BootOptions {
  seeded: boolean;
  /** Mount the app ahead of the settings plugin, as `os serve` does. */
  appFirst?: boolean;
  settings?: boolean;
  /** Create and alter no table, as `OS_SKIP_SCHEMA_SYNC=1` does. */
  skipSchemaSync?: boolean;
}

async function boot(filename: string, { seeded, appFirst, settings = true, skipSchemaSync = false }: BootOptions) {
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  const { logger } = kernel as unknown as { logger: { warn(message: string): void; error(message: string): void } };
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
  const events: string[] = [];

  await kernel.use(new ObjectQLPlugin({ skipSchemaSync }));
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename } }));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new I18nServicePlugin());
  await kernel.use({
    name: 'test.organizations',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(manifest: unknown): void }>('manifest').register({
        id: 'com.zz.identity', name: 'identity', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysOrganization],
      });
      for (const event of ['app:seeded', 'kernel:ready']) ctx.hook(event, () => { events.push(event); });
    },
  });
  if (appFirst) await kernel.use(new AppPlugin(app(seeded)));
  if (settings) {
    await kernel.use(new SettingsServicePlugin({ registerRoutes: false, cryptoProvider: new InMemoryCryptoProvider() }));
  }
  if (!appFirst) await kernel.use(new AppPlugin(app(seeded)));
  await kernel.bootstrap();

  return {
    ql: kernel.getService<ObjectQL>('objectql'),
    events,
    errors: () => error.mock.calls.map(([message]) => String(message)),
    preBindReads: () => warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes('Pre-bind READ')),
  };
}

/** A database whose one organization has chosen `timezone` and Chinese. */
async function savedZone(name: string, timezone: string): Promise<string> {
  const filename = join(dir, `${name}.sqlite`);
  const { ql } = await boot(filename, { seeded: false });
  await ql.insert('sys_organization', { id: 'org_1', name: 'Org', slug: 'default' }, SYS);
  const settings = kernel!.getService<SettingsService>('settings');
  await settings.set('localization', 'timezone', timezone, { tenantId: 'org_1' });
  await settings.set('localization', 'locale', 'zh-CN', { tenantId: 'org_1' });
  await kernel!.shutdown();
  kernel = undefined;
  return filename;
}

async function stamped(ql: ObjectQL, name: string) {
  const row = await ql.findOne('zz_visit', { ...SYS, where: { name } });
  expect(row, `the '${name}' row`).toBeTruthy();
  const { zone, day, greeting, handler_zone, default_day } = row!;
  return { zone, day, greeting, handler_zone, default_day };
}

describe('a row seeded at boot is stamped as one added by hand', () => {
  it.each([
    ['east of UTC', 'Pacific/Kiritimati', '2026-06-16', false],
    ['west of UTC', 'Pacific/Pago_Pago', '2026-06-14', false],
    ['west of UTC, the app mounted ahead of the settings plugin', 'Pacific/Pago_Pago', '2026-06-14', true],
  ])('%s', async (label, timezone, day, appFirst) => {
    const filename = await savedZone(label.replace(/\W+/g, '-'), timezone);
    const { ql, events, preBindReads } = await boot(filename, { seeded: true, appFirst });
    await ql.insert('zz_visit', { name: 'by hand' }, SYS);

    const byHand = await stamped(ql, 'by hand');
    expect(byHand).toEqual({ zone: timezone, day, greeting: 'NIHAO', handler_zone: timezone, default_day: day });
    expect(await stamped(ql, 'seeded')).toEqual(byHand);
    expect(preBindReads()).toEqual([]);
    // The seed still loads while plugins start.
    expect(events).toEqual(['app:seeded', 'kernel:ready']);
  }, 60_000);

  it('a kernel without the settings plugin still seeds, at the same moment, on the UTC day', async () => {
    const filename = join(dir, 'no-settings.sqlite');
    const first = await boot(filename, { seeded: false, settings: false });
    await first.ql.insert('sys_organization', { id: 'org_1', name: 'Org', slug: 'default' }, SYS);
    await kernel!.shutdown();
    const { ql, events } = await boot(filename, { seeded: true, settings: false });
    expect(await stamped(ql, 'seeded')).toEqual({
      zone: 'UTC', day: UTC_DAY, greeting: 'Hello', handler_zone: 'UTC', default_day: UTC_DAY,
    });
    expect(events).toEqual(['app:seeded', 'kernel:ready']);
  }, 60_000);

  it('a database without the settings tables refuses the row and names it; the next start seeds it', async () => {
    const filename = await savedZone('no-tables', 'Pacific/Pago_Pago');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
    for (const table of ['sys_setting', 'sys_platform_setting']) await driver.execute(`drop table ${table}`);
    await driver.disconnect();

    const refused = await boot(filename, { seeded: true, skipSchemaSync: true });
    expect(await refused.ql.find('zz_visit', SYS)).toEqual([]);
    const report = refused.errors().find((m) => m.includes('Failed to write zz_visit record #0 (name=seeded)'));
    expect(report).toContain("The database refused to run this query for object 'sys_platform_setting'");
    // The same row, added by hand, is refused too.
    await expect(refused.ql.insert('zz_visit', { name: 'by hand' }, SYS)).rejects.toMatchObject({ code: 'DATABASE_ERROR' });
    await kernel!.shutdown();

    const { ql } = await boot(filename, { seeded: true });
    expect(await stamped(ql, 'seeded')).toMatchObject({ zone: 'UTC', day: UTC_DAY });
  }, 60_000);
});
