// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48097] A job that says `timezone: 'organization'` runs on the clock its body
 * reads as `ctx.timezone`, and a saved Localization setting moves it.
 *
 * Measured in composition: a real `ObjectQL` on a real SQLite driver, the real
 * `SettingsService` over it and the real job service, which is scheduled through
 * the lowering every declared job goes through. What the timer has is read off
 * the schedule the handler is told, beside the `sys_job` row.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveLocalizationContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { SysJob, SysJobRun } from '@objectstack/platform-objects/audit';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysPlatformSetting, SysPlatformSettingAudit, SysSetting, SysSettingAudit } from '@objectstack/platform-objects/system';
import { CronJobAdapter, DbJobAdapter } from '@objectstack/service-job';
import { SettingsService, builtinSettingsManifests } from '@objectstack/service-settings';
import { defineJob } from '@objectstack/spec/system';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toBoundaryJobSchedule } from './job-schedule.js';

const ORG = 'org_zone_a';
const OTHER_ORG = 'org_zone_b';
const SYSTEM = { context: { isSystem: true } };

describe("a job's timezone: 'organization'", () => {
  let engine: ObjectQL;
  let settings: SettingsService;
  let jobs: DbJobAdapter;
  let dir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-job-zone-'));
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true }), true);
    await engine.init();
    for (const object of [SysJob, SysJobRun, SysOrganization, SysSetting, SysSettingAudit, SysPlatformSetting, SysPlatformSettingAudit]) {
      engine.registry.registerObject(object as any, 'zone');
    }
    await engine.syncSchemas();
    settings = new SettingsService({ engine: engine as any, env: {} });
    settings.registerManifest(builtinSettingsManifests.find((m) => m.namespace === 'localization')!);
    jobs = new DbJobAdapter({ engine: engine as any, cron: new CronJobAdapter(), settings: () => settings });
  });

  afterEach(async () => {
    await jobs.destroy();
    await engine.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  const setZone = (timezone: string, organizationId: string): Promise<unknown> =>
    settings.set('localization', 'timezone', timezone, { tenantId: organizationId });
  const row = async (name: string): Promise<any> => engine.findOne('sys_job', { where: { name }, ...SYSTEM } as any);

  /** Arm a declared job the way the artifact door does; answers the zone its next run is timed in. */
  async function arm(name: string, organization: string): Promise<() => Promise<string | undefined>> {
    const job = defineJob({
      name, organization, handler: 'noop', schedule: { type: 'cron', expression: '0 9 * * *', timezone: 'organization' },
    });
    let told: string | undefined;
    await jobs.schedule(name, toBoundaryJobSchedule(job.schedule, name, organization), async (ctx) => { told = ctx.schedule?.timezone; });
    return async () => { await jobs.trigger(name); return told; };
  }

  it('each job is on its own organization\'s clock, and only the one whose setting changes moves', async () => {
    await setZone('Asia/Shanghai', ORG);
    await setZone('Asia/Tokyo', OTHER_ORG);
    const first = await arm('zone_first', ORG);
    const second = await arm('zone_second', OTHER_ORG);
    expect([await first(), await second()]).toEqual(['Asia/Shanghai', 'Asia/Tokyo']);
    // The column judges the zone: the reserved value would not have been stored.
    expect((await row('zone_first')).timezone).toBe('Asia/Shanghai');

    await setZone('Europe/Berlin', ORG);
    await vi.waitFor(async () => expect((await row('zone_first')).timezone).toBe('Europe/Berlin'));
    expect([await first(), await second()]).toEqual(['Europe/Berlin', 'Asia/Tokyo']);
    expect((await resolveLocalizationContext({ ql: engine, settings, organizationId: ORG })).timezone).toBe('Europe/Berlin');
  });

  it('is UTC where no zone was ever set, and follows the first one that is', async () => {
    const zone = await arm('zone_unset', ORG);
    expect(await zone()).toBe('UTC');
    await setZone('America/New_York', ORG);
    await vi.waitFor(async () => expect((await row('zone_unset')).timezone).toBe('America/New_York'));
    expect(await zone()).toBe('America/New_York');
  });
});
