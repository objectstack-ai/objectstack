// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #48097 — a cron schedule with `timezone: 'organization'` runs on its
// organization's clock, and goes on with the new one when the setting changes.
// The timers are croner's own, on a moved clock; the zone is resolved by
// `resolveLocalizationContext` over a settings double. The composition with the
// real settings service and a real database is pinned in
// `packages/runtime/src/job-organization-zone.integration.test.ts`.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import type { IJobService, JobSchedule } from '@objectstack/spec/contracts';
import { ORGANIZATION_TIME_ZONE } from '@objectstack/spec/system';
import { CronJobAdapter } from './cron-job-adapter.js';
import { DbJobAdapter } from './db-job-adapter.js';
import { OrganizationZones } from './organization-zone.js';

const JOB = 'morning_mail';
const ORG = 'org_a';
const NINE: JobSchedule = { type: 'cron', expression: '0 9 * * *', timezone: ORGANIZATION_TIME_ZONE, organization: ORG };

/** The settings service as the resolver and the job service use it. */
function fakeSettings(zones: Record<string, string>) {
  const handlers = new Set<() => void>();
  const hold: { gate?: Promise<void> } = {};
  return {
    zones,
    hold,
    async get(_ns: string, key: string, ctx?: { tenantId?: string }) {
      await hold.gate;
      return { value: key === 'timezone' ? zones[ctx?.tenantId ?? ''] : undefined, source: 'tenant' };
    },
    subscribe(_ns: string, handler: () => void) {
      handlers.add(handler);
      return () => { handlers.delete(handler); };
    },
    listeners: () => handlers.size,
    set(org: string, zone: string) {
      zones[org] = zone;
      for (const handler of [...handlers]) handler();
    },
  };
}

/** Holds `sys_job`; `sys_setting` can be made unreadable. */
function fakeEngine() {
  const jobs: any[] = [];
  const state = { settingsDown: false };
  return {
    jobs,
    state,
    async find(object: string) {
      if (object === 'sys_setting' && state.settingsDown) throw new Error('database is away');
      return object === 'sys_job' ? jobs.map((row) => ({ ...row })) : [];
    },
    async insert(object: string, data: any) {
      if (object === 'sys_job') jobs.push({ ...data });
      return data;
    },
    async update(object: string, data: any, options?: any) {
      assertEngineUpdateDispatch(data, options);
      if (object === 'sys_job') Object.assign(jobs.find((row) => row.id === data.id) ?? {}, data);
      return data;
    },
  };
}

const warn = vi.fn();
const logger = { info: () => {}, warn, error: () => {} };

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-01-10T00:00:00Z') });
  warn.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

const until = (instant: string): Promise<unknown> => vi.advanceTimersByTimeAsync(Date.parse(instant) - Date.now());
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

/** Both assemblies that arm a cron: over the database, and the cron adapter as the job service. */
const ASSEMBLIES = {
  database(settings: unknown, engine = fakeEngine()) {
    const service: IJobService & { destroy(): Promise<void> } = new DbJobAdapter({
      engine: engine as any, logger, options: { recordRuns: false }, cron: new CronJobAdapter({ logger }), settings: () => settings,
    }) as any;
    return { service, engine };
  },
  cron(settings: unknown, engine = fakeEngine()) {
    const organizationZones = new OrganizationZones({ ql: () => engine, settings: () => settings, logger });
    const service: IJobService & { destroy(): Promise<void> } = new CronJobAdapter({ logger, organizationZones }) as any;
    return { service, engine };
  },
};

describe.each(Object.keys(ASSEMBLIES) as (keyof typeof ASSEMBLIES)[])('timezone: organization, %s', (kind) => {
  let close: () => Promise<void> = async () => {};
  afterEach(() => close());

  async function armed(settings: ReturnType<typeof fakeSettings>, schedule: JobSchedule = NINE) {
    const { service, engine } = ASSEMBLIES[kind](settings);
    close = () => service.destroy();
    const runs: string[] = [];
    const schedules: (JobSchedule | undefined)[] = [];
    const handler = async (ctx: { schedule?: JobSchedule }): Promise<void> => {
      runs.push(new Date(Math.floor(Date.now() / 1000) * 1000).toISOString());
      schedules.push(ctx.schedule);
    };
    await service.schedule(JOB, schedule, handler);
    return { service, engine, runs, schedules, handler };
  }

  it('runs at 9:00 of the organization, on both sides of its daylight-saving change', async () => {
    vi.setSystemTime(Date.parse('2026-03-07T00:00:00Z'));
    const { runs, schedules } = await armed(fakeSettings({ [ORG]: 'America/New_York', org_b: 'Asia/Tokyo' }));
    await until('2026-03-09T00:00:00Z');
    expect(runs).toEqual(['2026-03-07T14:00:00.000Z', '2026-03-08T13:00:00.000Z']);
    // What the handler is told is the real zone, and nothing of the reserved value.
    expect(schedules[0]).toEqual({ type: 'cron', expression: '0 9 * * *', timezone: 'America/New_York' });
  });

  it('runs at the new 9:00 from the next run on when the setting changes', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { runs, schedules } = await armed(settings);
    await until('2026-01-10T02:00:00Z');
    expect(runs).toEqual(['2026-01-10T01:00:00.000Z']);

    settings.set(ORG, 'Europe/Berlin');
    await until('2026-01-11T20:00:00Z');
    // Berlin's 9:00 of the same day was still to come, so that day has two runs.
    expect(runs.slice(1)).toEqual(['2026-01-10T08:00:00.000Z', '2026-01-11T08:00:00.000Z']);
    expect(schedules[1]?.timezone).toBe('Europe/Berlin');
  });

  it('a zone set around the settings service is heard of after the next run', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { runs } = await armed(settings);
    settings.zones[ORG] = 'Europe/Berlin';
    await until('2026-01-11T12:00:00Z');
    expect(runs).toEqual(['2026-01-10T01:00:00.000Z', '2026-01-10T08:00:00.000Z', '2026-01-11T08:00:00.000Z']);
  });

  it('a change announced while the job is being armed is not lost', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai', org_b: 'UTC' });
    const { service, runs, handler } = await armed(settings, { ...NINE, organization: 'org_b' });
    let open!: () => void;
    settings.hold.gate = new Promise((resolve) => { open = resolve; });
    const arming = service.schedule('second', NINE, handler);
    await settle();
    settings.set(ORG, 'Europe/Berlin');
    settings.zones[ORG] = 'Asia/Shanghai'; // what the read under way answers
    open();
    await arming;
    settings.zones[ORG] = 'Europe/Berlin';
    await until('2026-01-10T08:30:00Z');
    expect(runs).toEqual(['2026-01-10T08:00:00.000Z']);
  });

  it('a job cancelled while its zone is read, or after, is not armed by it', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { service, runs, handler } = await armed(settings);
    await service.cancel(JOB);
    settings.set(ORG, 'Europe/Berlin');

    let open!: () => void;
    settings.hold.gate = new Promise((resolve) => { open = resolve; });
    const arming = service.schedule('second', NINE, handler);
    await settle();
    await service.cancel('second');
    open();
    await arming;
    await until('2026-01-12T00:00:00Z');
    expect(runs).toEqual([]);
  });

  it('a zone that cannot be read leaves the one it has, and is asked for again', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { engine, runs } = await armed(settings);
    const zones = settings.zones;
    const answer = settings.get;
    settings.get = async () => { throw new Error('away'); };
    engine.state.settingsDown = true;
    settings.set(ORG, 'Europe/Berlin');
    await until('2026-01-10T00:00:10Z');
    settings.get = answer;
    engine.state.settingsDown = false;
    expect(zones[ORG]).toBe('Europe/Berlin');
    await until('2026-01-10T12:00:00Z');
    expect(runs).toEqual(['2026-01-10T08:00:00.000Z']);
  });

  it('stops listening when it is shut down', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { service, runs } = await armed(settings);
    const before = settings.listeners();
    await service.destroy();
    expect(settings.listeners()).toBe(before - 1);
    settings.set(ORG, 'Europe/Berlin');
    await until('2026-01-12T00:00:00Z');
    expect(runs).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a schedule that names a zone asks nothing of the settings', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { runs, schedules } = await armed(settings, { type: 'cron', expression: '0 9 * * *', timezone: 'America/New_York' });
    settings.set(ORG, 'Europe/Berlin');
    await until('2026-01-10T20:00:00Z');
    expect(runs).toEqual(['2026-01-10T14:00:00.000Z']);
    expect(schedules).toEqual([undefined]);
    expect(settings.listeners()).toBe(0);
  });
});

describe('timezone: organization, on the sys_job row', () => {
  it('keeps the real zone, and a changed zone does not switch a switched-off job on', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { service, engine } = ASSEMBLIES.database(settings);
    await service.schedule(JOB, NINE, async () => {});
    expect(engine.jobs).toMatchObject([{ name: JOB, schedule_expression: '0 9 * * *', timezone: 'Asia/Shanghai', active: true }]);

    engine.jobs[0].active = false; // switched off by another server
    settings.set(ORG, 'Europe/Berlin');
    await settle();
    expect(engine.jobs).toMatchObject([{ timezone: 'Europe/Berlin', active: false }]);
    await service.destroy();
  });

  it('tells a run started by hand and the replay guard the zone the timer has', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const { service } = ASSEMBLIES.database(settings);
    const seen: (string | undefined)[] = [];
    await service.schedule(JOB, NINE, async (ctx) => { seen.push(ctx.schedule?.timezone); });
    settings.set(ORG, 'Europe/Berlin');
    await settle();
    const asked: unknown[] = [];
    (service as unknown as DbJobAdapter).setReplayGuard(JOB, async (options) => { asked.push(options.schedule?.timezone); return { allow: true }; });
    await service.trigger(JOB);
    await service.replay!(JOB);
    expect(seen).toEqual(['Europe/Berlin', 'Europe/Berlin']);
    expect(asked).toEqual(['Europe/Berlin']);
    await service.destroy();
  });

  it('a zone that could not be read at the start is said so, and followed once it can be', async () => {
    const settings = fakeSettings({ [ORG]: 'Asia/Shanghai' });
    const answer = settings.get;
    settings.get = async () => { throw new Error('away'); };
    const engine = fakeEngine();
    engine.state.settingsDown = true;
    const { service } = ASSEMBLIES.database(settings, engine);
    await service.schedule(JOB, NINE, async () => {});
    expect(engine.jobs[0].timezone).toBe('UTC');
    expect(warn.mock.calls.flat().join('\n')).toMatch(/"morning_mail" follows its organization's time zone, which could not be read/);
    settings.get = answer;
    engine.state.settingsDown = false;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(engine.jobs[0].timezone).toBe('Asia/Shanghai');
    await service.destroy();
  });
});
