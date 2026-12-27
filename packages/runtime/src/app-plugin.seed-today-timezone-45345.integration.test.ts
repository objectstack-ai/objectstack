// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45345] `today()` written as a seed value names the day it names in a field
 * default of the same row: the organization's, not UTC's.
 *
 * The engine evaluates a field default and reads the organization's time zone
 * for it; the seed loader evaluates the seed's own values and handed the
 * evaluation no zone. One seeded row could therefore hold two days. The loader
 * now asks the engine's own step, for the context its writes carry.
 *
 * A real kernel on a SQLite file. The clock stands at 10:30 UTC, where the
 * zones used here are both on another day than UTC. The yardstick for a seed
 * value is the field default beside it, which carries the same expression.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { InMemoryCryptoProvider, SettingsServicePlugin, type SettingsService } from '@objectstack/service-settings';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
// The app plugin imports it while it starts; loaded here, outside any case's clock.
import '@objectstack/metadata';

const NOW = '2026-06-15T10:30:00Z';
const SYS = { context: { isSystem: true } } as const;
const KIRITIMATI = 'Pacific/Kiritimati'; // UTC+14: 2026-06-16
const PAGO_PAGO = 'Pacific/Pago_Pago'; // UTC-11: 2026-06-14

/** Column → its type and the expression both the seed and the field default carry. */
const CELLS = {
  text_today: ['text', 'isoDate(today())'],
  date_today: ['date', 'today()'],
  datetime_today: ['datetime', 'today()'],
  date_ahead: ['date', 'daysFromNow(3)'],
  date_ago: ['date', 'daysAgo(3)'],
  date_now: ['date', 'now()'],
  datetime_now: ['datetime', 'now()'],
} as const;
type Cell = keyof typeof CELLS;
const cel = (source: string) => ({ dialect: 'cel', source });

/** Each cell twice: the bare name takes the seed's value, `default_…` the field default's. */
const VISIT = {
  name: 'zz_visit',
  label: 'Visit',
  fields: Object.fromEntries([
    ['name', { type: 'text', label: 'Name' }],
    ...Object.entries(CELLS).flatMap(([name, [type, source]]) => [
      [name, { type, label: name }],
      [`default_${name}`, { type, label: `default ${name}`, defaultValue: cel(source) }],
    ]),
  ]),
};
const SHARED = { ...VISIT, name: 'zz_shared', label: 'Shared', tenancy: { enabled: false } };
/** Two objects that name no day themselves. */
const [NOTE, MEMO] = ['zz_note', 'zz_memo'].map((name) => ({
  name, label: name, fields: { name: { type: 'text', label: 'Name' }, day: { type: 'date', label: 'Day' } },
}));

/** Ids in a shape the loader keeps as written; any other text is looked up as a name. */
const EAST = '11111111-1111-4111-8111-111111111111';
const WEST = '22222222-2222-4222-8222-222222222222';

const seedValues = Object.fromEntries(Object.entries(CELLS).map(([name, [, source]]) => [name, cel(source)]));
const seedOf = (mode?: 'upsert') => ({ object: 'zz_visit', externalId: 'name', ...(mode ? { mode } : {}), records: [{ name: 'seeded', ...seedValues }] });

const dayIn = { [KIRITIMATI]: '2026-06-16', UTC: '2026-06-15', [PAGO_PAGO]: '2026-06-14' };
const shifted = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
/**
 * What every cell holds where today is `day`. `now()` is an instant and follows
 * no zone: in a `date` column it leaves its UTC day, as the field default does.
 */
const cellsOn = (day: string): Record<Cell, string> => ({
  text_today: day,
  date_today: day,
  datetime_today: `${day}T00:00:00.000Z`,
  date_ahead: shifted(day, 3),
  date_ago: shifted(day, -3),
  date_now: '2026-06-15',
  datetime_now: '2026-06-15T10:30:00.000Z',
});

const dir = mkdtempSync(join(tmpdir(), 'os-45345-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let kernel: ObjectKernel | undefined;
const stop = async () => {
  await kernel?.shutdown();
  kernel = undefined;
};
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
});
afterEach(async () => {
  await stop();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function boot(name: string, data: unknown[] = [], { settings = true } = {}): Promise<ObjectQL> {
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename: join(dir, `${name}.sqlite`) } }));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use({
    name: 'test.organizations',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(manifest: unknown): void }>('manifest').register({
        id: 'com.zz.identity', name: 'identity', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysOrganization],
      });
    },
  });
  if (settings) {
    await kernel.use(new SettingsServicePlugin({ registerRoutes: false, cryptoProvider: new InMemoryCryptoProvider() }));
  }
  await kernel.use(new AppPlugin({
    manifest: { id: 'com.zz.visits', name: 'visits', version: '1.0.0' }, objects: [VISIT, SHARED, NOTE, MEMO], data,
  }));
  await kernel.bootstrap();
  return kernel.getService<ObjectQL>('objectql');
}

const organization = (ql: ObjectQL, id: string, name = id) => ql.insert('sys_organization', { id, name, slug: id }, SYS);
const replay = (id: string) =>
  kernel!.getService<(id: string) => Promise<{ inserted: number; errors: unknown[] }>>('seed-replayer')(id);
const saveZone = (zone: string, tenantId: string) =>
  kernel!.getService<SettingsService>('settings').set('localization', 'timezone', zone, { tenantId });

/** The one row `where` finds: its seeded cells and its field defaults. */
async function cells(ql: ObjectQL, where: Record<string, unknown> = { name: 'seeded' }, object = 'zz_visit') {
  const rows = await ql.find(object, { ...SYS, where });
  expect(rows).toHaveLength(1);
  const pick = (prefix: string) => Object.fromEntries(Object.keys(CELLS).map((cell) => [cell, rows[0]![`${prefix}${cell}`]]));
  return { seeded: pick(''), defaults: pick('default_') };
}

/** A database whose one organization has chosen `zone`. */
async function savedZone(name: string, zone: string): Promise<void> {
  await organization(await boot(name), 'org_1');
  await saveZone(zone, 'org_1');
  await stop();
}

describe('a day written as a seed value is the day a field default of the same row holds', () => {
  it.each([
    ['east of UTC', KIRITIMATI],
    ['west of UTC', PAGO_PAGO],
  ] as const)('%s, in the seed an app loads at boot', async (label, zone) => {
    const name = label.replace(/\W+/g, '-');
    await savedZone(name, zone);
    const { seeded, defaults } = await cells(await boot(name, [seedOf()]));
    expect(seeded).toEqual(cellsOn(dayIn[zone]));
    expect(seeded).toEqual(defaults);
  }, 60_000);

  it('in the organization each replay seeds, and in the one a record names itself', async () => {
    const named = (name: string, organization_id: unknown) => ({ ...seedOf().records[0], name, organization_id });
    const ql = await boot('replay', [{ ...seedOf(), records: [
      ...seedOf().records, named('by expression', cel('os.org.id')), named('in west', WEST),
    ] }]);
    // The boot wrote the row that names its organization, before any zone was chosen.
    const [early] = await ql.find('zz_visit', SYS);
    await ql.delete('zz_visit', { ...SYS, where: { id: early!.id } });
    for (const [id, zone] of [[EAST, KIRITIMATI], [WEST, PAGO_PAGO]] as const) {
      await organization(ql, id);
      await saveZone(zone, id);
    }
    expect((await replay(EAST)).errors).toEqual([]);
    expect((await replay(WEST)).errors).toEqual([]);

    for (const [name, organization_id, zone] of [
      ['seeded', EAST, KIRITIMATI], ['seeded', WEST, PAGO_PAGO],
      ['by expression', EAST, KIRITIMATI], ['by expression', WEST, PAGO_PAGO], ['in west', WEST, PAGO_PAGO],
    ] as const) {
      const { seeded, defaults } = await cells(ql, { name, organization_id });
      expect(seeded, `${name}, ${zone}`).toEqual(cellsOn(dayIn[zone]));
      expect(seeded, `${name}, ${zone}`).toEqual(defaults);
    }
  }, 60_000);

  it('where a record names the organization by its name', async () => {
    const ql = await boot('by-name', [{ ...seedOf(), records: [{ ...seedOf().records[0], organization_id: 'Acme' }] }]);
    await organization(ql, 'org_1', 'Acme');
    await saveZone(KIRITIMATI, 'org_1');
    expect((await replay('org_1')).errors).toEqual([]);
    const { seeded, defaults } = await cells(ql, { name: 'seeded', organization_id: 'org_1' });
    expect(seeded).toEqual(cellsOn(dayIn[KIRITIMATI]));
    expect(seeded).toEqual(defaults);
  }, 60_000);

  it('on a later boot for an upsert seed, while a seed that only creates leaves its row alone', async () => {
    const data = [seedOf('upsert'), { object: 'zz_note', externalId: 'name', records: [{ name: 'created once', day: cel('today()') }] }];
    await organization(await boot('upsert'), 'org_1');
    await stop();
    const first = await boot('upsert', data);
    expect((await cells(first)).seeded).toEqual(cellsOn(dayIn.UTC));
    await saveZone(KIRITIMATI, 'org_1');
    await stop();

    const second = await boot('upsert', data);
    expect((await cells(second)).seeded).toEqual(cellsOn(dayIn[KIRITIMATI]));
    expect(await second.find('zz_note', SYS)).toMatchObject([{ day: dayIn.UTC }]);
  }, 60_000);
});

describe('a load with no zone of its own', () => {
  /** Shared by every organization, so a load that names none still writes it. */
  const shared = [{ ...seedOf(), object: 'zz_shared' }];
  const sharedCells = async (ql: ObjectQL) => cells(ql, { name: 'seeded' }, 'zz_shared');

  it('stays on UTC when it names no organization', async () => {
    const { seeded, defaults } = await sharedCells(await boot('no-organization', shared));
    expect(seeded).toEqual(cellsOn(dayIn.UTC));
    expect(seeded).toEqual(defaults);
  }, 60_000);

  it('takes the zone the deployment sets for everyone, as the field default does', async () => {
    vi.stubEnv('OS_LOCALIZATION_TIMEZONE', PAGO_PAGO);
    const { seeded, defaults } = await sharedCells(await boot('deployment-zone', shared));
    expect(seeded).toEqual(cellsOn(dayIn[PAGO_PAGO]));
    expect(seeded).toEqual(defaults);
  }, 60_000);

  it('stays on UTC on a kernel without the settings service', async () => {
    await savedZone('no-settings', KIRITIMATI);
    const { seeded, defaults } = await cells(await boot('no-settings', [seedOf()], { settings: false }));
    expect(seeded).toEqual(cellsOn(dayIn.UTC));
    expect(seeded).toEqual(defaults);
  }, 60_000);

  it('stays on UTC, and still loads, when the zone cannot be read', async () => {
    const ql = await boot('unreadable', [seedOf()]);
    await organization(ql, 'org_1');
    vi.spyOn(kernel!.getService<SettingsService>('settings'), 'getMany').mockRejectedValue(new Error('settings are down'));
    expect((await replay('org_1')).errors).toEqual([]);
    expect((await cells(ql)).seeded).toEqual(cellsOn(dayIn.UTC));
  }, 60_000);
});

it('a load reads the zone once, and not at all when no record holds an expression', async () => {
  const notes = (object: string, day: unknown) => ({
    object, externalId: 'name', records: ['a', 'b', 'c'].map((name) => ({ name: `${object} ${name}`, day })),
  });
  // Neither object names a day, so the engine itself asks for no zone here.
  const ql = await boot('reads', [notes('zz_note', cel('today()')), notes('zz_memo', cel('daysAgo(1)'))]);
  await organization(ql, 'org_1');
  await saveZone(KIRITIMATI, 'org_1');
  const slot = Symbol.for('objectstack.objectql.contextTimezone');
  const engine = ql as unknown as Record<symbol, (context: unknown) => unknown>;
  const step = vi.fn(engine[slot]!);
  engine[slot] = step;
  expect((await replay('org_1')).inserted).toBe(6);
  expect(step.mock.calls).toEqual([[expect.objectContaining({ isSystem: true, tenantId: 'org_1' })]]);
  expect(await ql.find('zz_note', SYS)).toMatchObject(Array(3).fill({ day: dayIn[KIRITIMATI] }));
  await stop();

  const literal = await boot('no-expression', [notes('zz_note', '2026-01-01')]);
  await organization(literal, 'org_1');
  const literalEngine = literal as unknown as Record<symbol, (context: unknown) => unknown>;
  const unasked = vi.fn(literalEngine[slot]!);
  literalEngine[slot] = unasked;
  expect((await replay('org_1')).inserted).toBe(3);
  expect(unasked).not.toHaveBeenCalled();
}, 60_000);
