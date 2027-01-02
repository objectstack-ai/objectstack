// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48097] A job that says `timezone: 'organization'` runs on the clock its body
 * reads as `ctx.timezone`, and a saved Localization setting moves it without a
 * restart.
 *
 * Measured in composition: a real kernel with the real settings and job plugins
 * over a SQLite file. Each job is scheduled through the lowering every declared
 * job goes through. Which zone the timer has is read off the schedule the handler
 * is told and the `sys_job` row, whose column refuses anything but a real zone.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { JobServicePlugin, type DbJobAdapter } from '@objectstack/service-job';
import { InMemoryCryptoProvider, SettingsServicePlugin, type SettingsService } from '@objectstack/service-settings';
import { defineJob } from '@objectstack/spec/system';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { toBoundaryJobSchedule } from './job-schedule.js';

const ORG = 'org_zone_a';
const OTHER_ORG = 'org_zone_b';
const SYSTEM = { context: { isSystem: true } } as const;

describe("a job's timezone: 'organization'", () => {
  let kernel: ObjectKernel | undefined;
  let dir: string;
  let jobs: DbJobAdapter;
  let ql: ObjectQL;
  /** What each job's handler was last told its timer has. */
  let told: Record<string, string | undefined>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-job-zone-'));
    await boot();
    for (const id of [ORG, OTHER_ORG]) await ql.insert('sys_organization', { id, name: id, slug: id.replaceAll('_', '-') }, SYSTEM);
  });
  afterEach(async () => {
    await kernel?.shutdown();
    kernel = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  /** Starts the server; `declared` are armed while it is still starting, as an app's jobs are. */
  async function boot(declared: [name: string, organization: string][] = []): Promise<void> {
    await kernel?.shutdown();
    told = {};
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename: join(dir, 'data.sqlite') } }));
    await kernel.use(new PlatformObjectsPlugin());
    await kernel.use(new JobServicePlugin());
    await kernel.use({
      name: 'test.declared-jobs',
      version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql', 'com.objectstack.service.job'],
      async init(ctx: PluginContext) {
        ctx.getService<{ register(manifest: unknown): void }>('manifest').register({
          id: 'com.zz.identity', name: 'identity', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysOrganization],
        });
        ctx.hook('kernel:ready', async () => {
          jobs = ctx.getService<DbJobAdapter>('job');
          for (const [name, organization] of declared) await arm(name, organization);
        });
      },
    });
    await kernel.use(new SettingsServicePlugin({ registerRoutes: false, env: {}, cryptoProvider: new InMemoryCryptoProvider() }));
    await kernel.bootstrap();
    jobs = kernel.getService<DbJobAdapter>('job');
    ql = kernel.getService<ObjectQL>('objectql');
  }

  async function arm(name: string, organization?: string): Promise<void> {
    const job = defineJob({
      name, organization, handler: 'noop', schedule: { type: 'cron', expression: '0 9 * * *', timezone: 'organization' },
    });
    await jobs.schedule(name, toBoundaryJobSchedule(job.schedule, name, organization), async (ctx) => { told[name] = ctx.schedule?.timezone; });
  }
  const setZone = (timezone: string, tenantId: string): Promise<unknown> =>
    kernel!.getService<SettingsService>('settings').set('localization', 'timezone', timezone, { tenantId });
  const rowZone = async (name: string): Promise<unknown> => (await ql.find('sys_job', { where: { name }, ...SYSTEM }))[0]?.timezone;
  const timerZone = async (name: string): Promise<string | undefined> => {
    await jobs.trigger(name);
    return told[name];
  };

  it('is its own organization\'s zone, and a saved setting moves the jobs of that organization only', async () => {
    await setZone('Asia/Shanghai', ORG);
    await setZone('Asia/Tokyo', OTHER_ORG);
    await arm('zone_first', ORG);
    await arm('zone_second', OTHER_ORG);
    expect([await timerZone('zone_first'), await timerZone('zone_second')]).toEqual(['Asia/Shanghai', 'Asia/Tokyo']);
    expect([await rowZone('zone_first'), await rowZone('zone_second')]).toEqual(['Asia/Shanghai', 'Asia/Tokyo']);

    await setZone('Europe/Berlin', ORG);
    await vi.waitFor(async () => expect(await rowZone('zone_first')).toBe('Europe/Berlin'));
    expect([await timerZone('zone_first'), await timerZone('zone_second')]).toEqual(['Europe/Berlin', 'Asia/Tokyo']);
    expect(await rowZone('zone_second')).toBe('Asia/Tokyo');
  }, 60_000);

  it('takes no organization\'s zone on a guess: one with no row, and none named among several, run in the default', async () => {
    await setZone('Asia/Shanghai', ORG);
    await setZone('Asia/Tokyo', OTHER_ORG);
    await arm('zone_no_row', 'org_that_is_not_there');
    await arm('zone_undeclared');
    expect([await timerZone('zone_no_row'), await timerZone('zone_undeclared')]).toEqual(['UTC', 'UTC']);
    expect([await rowZone('zone_no_row'), await rowZone('zone_undeclared')]).toEqual(['UTC', 'UTC']);
  }, 60_000);

  it('is the one organization\'s zone where the job names none and there is only one', async () => {
    await ql.delete('sys_organization', { where: { id: OTHER_ORG }, ...SYSTEM });
    await setZone('Asia/Shanghai', ORG);
    await arm('zone_only_one');
    expect([await timerZone('zone_only_one'), await rowZone('zone_only_one')]).toEqual(['Asia/Shanghai', 'Asia/Shanghai']);
  }, 60_000);

  it('is UTC where no zone was ever set, follows the first one that is, and has it again after a restart', async () => {
    await arm('zone_unset', ORG);
    expect([await timerZone('zone_unset'), await rowZone('zone_unset')]).toEqual(['UTC', 'UTC']);
    await setZone('America/New_York', ORG);
    await vi.waitFor(async () => expect(await rowZone('zone_unset')).toBe('America/New_York'));

    await boot([['zone_unset', ORG]]);
    expect([await timerZone('zone_unset'), await rowZone('zone_unset')]).toEqual(['America/New_York', 'America/New_York']);
  }, 60_000);
});
