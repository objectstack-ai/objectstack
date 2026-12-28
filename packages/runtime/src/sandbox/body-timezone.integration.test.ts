// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44366] A hook, an action and a job body read their organization's time zone
 * as `ctx.timezone`, so the day a body names is the day a formula's `today()`
 * names for a signed-in user of that organization. [#45099] They read its
 * default currency as `ctx.currency`, from the same resolution.
 *
 * Measured in composition: a real `ObjectQL` on a real SQLite driver, the real
 * `SettingsService` over it, the real body-runner factories and the real
 * `QuickJSScriptRunner`. The job runs on its worker thread, as it ships. The
 * clock is not moved: each case runs in a zone that is on another day than UTC
 * at that moment, chosen among the two ends of the calendar.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { resolveLocalizationContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysPlatformSetting, SysPlatformSettingAudit, SysSetting, SysSettingAudit } from '@objectstack/platform-objects/system';
import { SettingsService, builtinSettingsManifests } from '@objectstack/service-settings';
import { build, type Options } from 'tsup';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { actionBodyRunnerFactory, hookBodyRunnerFactory, jobBodyRunnerFactory, withInProcessHookTitle } from './body-runner.js';
import { configureJobWorkerEntry, jobWorkersStarted } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const EAST = 'Pacific/Kiritimati'; // UTC+14
const WEST = 'Pacific/Pago_Pago'; // UTC-11
const ORG = 'org_zone_a';
const OTHER_ORG = 'org_zone_b';

/** The formula says the day a signed-in user sees; the text column takes what a body read. */
const NOTE = {
  name: 'zone_note',
  fields: {
    seen: { type: 'text', name: 'seen' },
    day: { type: 'formula', name: 'day', returnType: 'text', expression: { dialect: 'cel', source: 'isoDate(today())' } },
  },
};

/** The line the docs give an author: this moment as a day in the organization's zone. */
const DAY = `new Intl.DateTimeFormat('en-CA', { timeZone: ctx.timezone }).format(new Date())`;
const SEEN = `ctx.timezone + ' ' + ${DAY}`;

let workdir: string;
beforeAll(async () => {
  // As `shared-related-record.integration.test.ts`: the package runs from source
  // here, with no built job worker beside it, so the one it ships is bundled.
  workdir = mkdtempSync(fileURLToPath(new URL('../../node_modules/.body-timezone-test-', import.meta.url)));
  const { jobWorkerConfig } = (await import(new URL('../../tsup.config.ts', import.meta.url).href)) as { jobWorkerConfig: Options };
  await build({ ...jobWorkerConfig, outDir: workdir, format: ['esm'], sourcemap: false, config: false, silent: true });
}, 60_000);
afterAll(() => rmSync(workdir, { recursive: true, force: true }));

describe('ctx.timezone in a hook, an action and a job body', () => {
  const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
  let engine: ObjectQL;
  let settings: SettingsService;
  let dir: string;

  beforeEach(async () => {
    configureJobWorkerEntry({ url: pathToFileURL(join(workdir, 'quickjs-job-worker.js')) });
    dir = mkdtempSync(join(tmpdir(), 'os-body-timezone-'));
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true }), true);
    await engine.init();
    for (const object of [NOTE, SysOrganization, SysSetting, SysSettingAudit, SysPlatformSetting, SysPlatformSettingAudit]) {
      engine.registry.registerObject(object as any, 'zone');
    }
    await engine.syncSchemas();
    useSettings({});
  });

  afterEach(async () => {
    configureJobWorkerEntry(undefined);
    await engine.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  function useSettings(env: Record<string, string>): void {
    settings = new SettingsService({ engine: engine as any, env });
    settings.registerManifest(builtinSettingsManifests.find((m) => m.namespace === 'localization')!);
  }
  const setZone = (timezone: string, organizationId: string): Promise<unknown> =>
    settings.set('localization', 'timezone', timezone, { tenantId: organizationId });
  const setCurrency = (currency: string, organizationId: string): Promise<unknown> =>
    settings.set('localization', 'currency', currency, { tenantId: organizationId });

  const options = () => ({
    ql: engine,
    appId: 'zone',
    getService: (name: string) => {
      if (name === 'settings') return settings;
      throw new Error(`no service '${name}'`);
    },
  });
  const bindBody = (hook: Record<string, unknown>, source: string): void => {
    engine.setDefaultBodyRunner(hookBodyRunnerFactory(runner, options()));
    bindHooksToEngine(engine, [{ ...hook, body: { language: 'js', source, capabilities: ['api.read'] } } as any], { packageId: 'zone' });
  };

  /** The context a signed-in user of `organizationId` has: zone and currency are resolved with the request. */
  const signedIn = async (organizationId: string) => {
    const { timezone, locale, currency } = await resolveLocalizationContext({ ql: engine, settings, organizationId, userId: 'u_1' });
    return { userId: 'u_1', tenantId: organizationId, timezone, locale, workspaceLocale: locale, currency };
  };
  /** `today()` as that user reads it in a formula field. */
  const formulaDay = async (organizationId: string): Promise<string> => {
    const context = await signedIn(organizationId);
    const { id }: any = await engine.insert('zone_note', { seen: 'formula' }, { context });
    return ((await engine.findOne('zone_note', { where: { id }, context })) as any).day;
  };

  const fromHook = async (context: Record<string, unknown>): Promise<string> =>
    ((await engine.insert('zone_note', { seen: '' }, { context })) as any).seen;
  const fromAction = (executionContext?: Record<string, unknown>, seen = SEEN): Promise<unknown> =>
    actionBodyRunnerFactory(runner, options())({
      name: 'zone_action', type: 'script', body: { language: 'js', source: `return ${seen};`, capabilities: [] },
    })!({ params: {}, engine, executionContext });
  const fromJob = async (organization?: string, seen = SEEN): Promise<unknown> => {
    const lines: string[] = [];
    const logger = { info: (line: string) => lines.push(line), warn() {}, error() {}, debug() {} };
    const started = jobWorkersStarted();
    await jobBodyRunnerFactory(runner, { ...options(), logger })({
      name: 'zone_job', organization, body: { language: 'js', source: `ctx.log.info('seen=' + ${seen});`, capabilities: ['log'] },
    })!({ jobId: 'run_1' });
    expect(jobWorkersStarted()).toBe(started + 1);
    return lines.map((line) => /seen=(.*)$/.exec(line)?.[1]).find(Boolean);
  };

  it.each([['east', EAST], ['west', WEST]])('is the zone set for the organization, %s of UTC, and names the day today() names', async (_side, zone) => {
    await setZone(zone, ORG);
    await setZone('Asia/Tokyo', OTHER_ORG);
    bindBody({ name: 'zone_hook', object: 'zone_note', events: ['beforeInsert'] }, `if (!ctx.input.seen) ctx.input.seen = ${SEEN};`);

    const expected = `${zone} ${await formulaDay(ORG)}`;
    expect(await fromHook(await signedIn(ORG))).toBe(expected);
    expect(await fromHook({ isSystem: true, tenantId: ORG })).toBe(expected);
    expect(await fromAction({ ...(await signedIn(ORG)), isSystem: true })).toBe(expected);
    expect(await fromAction({ isSystem: true, tenantId: ORG })).toBe(expected);
    expect(await fromJob(ORG)).toBe(expected);
  }, 60_000);

  it('is the zone the environment pins, over the organization\'s own', async () => {
    await setZone('Asia/Tokyo', ORG);
    for (const zone of [EAST, WEST]) {
      useSettings({ OS_LOCALIZATION_TIMEZONE: zone });
      const expected = `${zone} ${await formulaDay(ORG)}`;
      bindBody({ name: 'zone_hook', object: 'zone_note', events: ['beforeInsert'] }, `if (!ctx.input.seen) ctx.input.seen = ${SEEN};`);
      expect(await fromHook({ isSystem: true, tenantId: ORG })).toBe(expected);
      expect(await fromAction({ isSystem: true, tenantId: ORG })).toBe(expected);
      expect(await fromJob(ORG)).toBe(expected);
      expect(await fromJob()).toBe(expected);
    }
  }, 60_000);

  it('is UTC where nobody set a zone, and for an anonymous write', async () => {
    const utc = /^UTC \d{4}-\d{2}-\d{2}$/;
    expect(await fromJob()).toMatch(utc);
    expect(await fromAction()).toMatch(utc);
    await setZone(EAST, ORG);
    bindBody({ name: 'zone_hook', object: 'zone_note', events: ['beforeInsert'] }, `if (!ctx.input.seen) ctx.input.seen = ${SEEN};`);
    expect(await fromHook({ tenantId: ORG })).toMatch(utc);
  }, 60_000);

  it('reads no setting where the context names the zone, and one for many runs where it does not', async () => {
    await setZone(EAST, ORG);
    bindBody({ name: 'zone_hook', object: 'zone_note', events: ['beforeInsert'] }, `if (!ctx.input.seen) ctx.input.seen = ${SEEN};`);
    const context = await signedIn(ORG);
    const reads = vi.spyOn(settings, 'getMany');
    await fromHook(context);
    await fromAction({ ...context, isSystem: true });
    expect(reads).toHaveBeenCalledTimes(0);
    for (let run = 0; run < 3; run++) await fromHook({ isSystem: true, tenantId: ORG });
    await fromAction({ isSystem: true, tenantId: ORG });
    expect(reads).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('is read inside the transaction a system write stands in', async () => {
    await setZone(EAST, ORG);
    bindBody({ name: 'zone_hook', object: 'zone_note', events: ['beforeInsert'] }, `if (!ctx.input.seen) ctx.input.seen = ${SEEN};`);
    const seen = await engine.transaction((context: any) => fromHook(context), { isSystem: true, tenantId: ORG } as any);
    expect(seen).toContain(EAST);
  }, 20_000);

  it('gives an in-process handler the same key', async () => {
    await setZone(EAST, ORG);
    const has: boolean[] = [];
    bindHooksToEngine(engine, [{
      name: 'zone_handler', object: 'zone_note', events: ['beforeInsert'],
      handler: async (ctx: any) => { has.push('timezone' in ctx); ctx.input.seen = ctx.timezone; },
    } as any], { packageId: 'zone', wrapHandler: (handler: any, hook: any) => withInProcessHookTitle(handler, engine, hook, options()) } as any);
    expect(await fromHook({ isSystem: true, tenantId: ORG })).toBe(EAST);
    expect(await fromHook({ userId: 'u_1', tenantId: ORG, timezone: WEST })).toBe(WEST);
    expect(has).toEqual([true, true]);
  });

  describe('ctx.currency', () => {
    const CURRENCY = 'String(ctx.currency)';
    /** What a job body and an action body with no organization read, run as the system. A record always has one, so no hook. */
    const nowhere = async (): Promise<unknown[]> => [await fromAction({ isSystem: true }, CURRENCY), await fromJob(undefined, CURRENCY)];
    /** What a hook, an action and a job body of `organization` read, each run as the system. */
    const everywhere = async (organization: string): Promise<unknown[]> => {
      bindBody({ name: 'zone_hook', object: 'zone_note', events: ['beforeInsert'] }, `if (!ctx.input.seen) ctx.input.seen = ${CURRENCY};`);
      const system = { isSystem: true, tenantId: organization };
      return [await fromHook(system), await fromAction(system, CURRENCY), await fromJob(organization, CURRENCY)];
    };
    const all = (currency: string) => [currency, currency, currency];

    it('is the one each organization set, and undefined where nobody set one', async () => {
      expect(await everywhere(ORG)).toEqual(all('undefined'));
      expect(await nowhere()).toEqual(['undefined', 'undefined']);
      await setCurrency('CNY', ORG);
      await setCurrency('EUR', OTHER_ORG);
      expect(await everywhere(ORG)).toEqual(all('CNY'));
      expect(await everywhere(OTHER_ORG)).toEqual(all('EUR'));
    }, 60_000);

    it('is the one the environment pins, with no setting stored and over a stored one', async () => {
      useSettings({ OS_LOCALIZATION_CURRENCY: 'CHF' });
      expect(await everywhere(ORG)).toEqual(all('CHF'));
      expect(await nowhere()).toEqual(['CHF', 'CHF']);
      useSettings({});
      await setCurrency('CNY', ORG);
      useSettings({ OS_LOCALIZATION_CURRENCY: 'CHF' });
      expect(await everywhere(ORG)).toEqual(all('CHF'));
    }, 60_000);

    it('is the one the context names; a request that found none reads nothing again', async () => {
      const hookAndAction = async (context: Record<string, unknown>) =>
        [await fromHook(context), await fromAction({ ...context, isSystem: true }, CURRENCY)];
      await everywhere('org_zone_c'); // binds the hook
      // An organization each, whose system answer no run has asked for yet: a second read would show.
      const none = await signedIn(ORG);
      const named = { userId: 'u_1', tenantId: OTHER_ORG, timezone: WEST, currency: 'JPY' };
      const reads = vi.spyOn(settings, 'getMany');
      expect(await hookAndAction(none)).toEqual(['undefined', 'undefined']);
      expect(await hookAndAction(named)).toEqual(['JPY', 'JPY']);
      expect(reads).toHaveBeenCalledTimes(0);
    }, 30_000);

    it('is resolved for a context that names the zone alone, with one read, and the zone stays the context\'s', async () => {
      await setCurrency('CNY', ORG);
      await setZone(EAST, ORG);
      const reads = vi.spyOn(settings, 'getMany');
      const context = { userId: 'u_1', tenantId: ORG, timezone: WEST };
      expect(await fromAction(context, `ctx.timezone + ' ' + ctx.currency`)).toBe(`${WEST} CNY`);
      expect(await fromAction({ isSystem: true, tenantId: ORG }, `ctx.timezone + ' ' + ctx.currency`)).toBe(`${EAST} CNY`);
      expect(reads).toHaveBeenCalledTimes(1);
    }, 30_000);

    it('is undefined for an anonymous write', async () => {
      await everywhere(ORG); // binds the hook
      await setCurrency('CNY', ORG);
      expect(await fromHook({ tenantId: ORG })).toBe('undefined');
    }, 30_000);

    it('gives an in-process handler the same key', async () => {
      const seen: unknown[] = [];
      bindHooksToEngine(engine, [{
        name: 'zone_handler', object: 'zone_note', events: ['beforeInsert'],
        handler: async (ctx: any) => { seen.push('currency' in ctx, ctx.currency); },
      } as any], { packageId: 'zone', wrapHandler: (handler: any, hook: any) => withInProcessHookTitle(handler, engine, hook, options()) } as any);
      await fromHook({ isSystem: true, tenantId: ORG });
      await setCurrency('CNY', ORG);
      await fromHook({ isSystem: true, tenantId: ORG });
      expect(seen).toEqual([false, undefined, true, 'CNY']);
    }, 30_000);
  });

  describe('a hook on every object, which also fires on the settings the zone is read from', () => {
    // The body reads an app object, so the hook fires again, on a table that is
    // not the platform's, while the first resolution still waits for it.
    /** The same resolution a request without a user, or a body, starts: they join one read. */
    const resolution = () => resolveLocalizationContext({ ql: engine, settings, organizationId: ORG });

    it('a body: the resolution ends, and the zone is still the organization\'s elsewhere', async () => {
      await setZone(EAST, ORG);
      const lines: string[] = [];
      const logger = { info: (line: string) => lines.push(line), warn() {}, error() {}, debug() {} };
      engine.setDefaultBodyRunner(hookBodyRunnerFactory(runner, { ...options(), logger }));
      bindHooksToEngine(engine, [{
        name: 'zone_every', object: '*', events: ['afterFind'],
        body: {
          language: 'js', capabilities: ['api.read', 'log'],
          source: `if (ctx.object !== 'zone_note') { await ctx.api.object('zone_note').find({}); } ctx.log.info('at=' + ctx.object + ' ' + ctx.timezone);`,
        },
      } as any], { packageId: 'zone' });
      expect((await resolution()).timezone).toBe(EAST);
      const during = lines.map((line) => /at=(.*)$/.exec(line)?.[1]).filter(Boolean);
      expect(during).toContain('sys_setting UTC');
      expect(during).toContain('zone_note UTC');
      lines.length = 0;
      await engine.find('zone_note', { context: { isSystem: true, tenantId: ORG } });
      expect(lines.join('\n')).toContain(`at=zone_note ${EAST}`);
    }, 20_000);

    it('an in-process handler', async () => {
      await setZone(EAST, ORG);
      const at: string[] = [];
      bindHooksToEngine(engine, [{
        name: 'zone_every', object: '*', events: ['afterFind'],
        handler: async (ctx: any) => {
          if (ctx.object !== 'zone_note') await ctx.api.object('zone_note').find({});
          at.push(`${ctx.object} ${ctx.timezone}`);
        },
      } as any], { packageId: 'zone', wrapHandler: (handler: any, hook: any) => withInProcessHookTitle(handler, engine, hook, options()) } as any);
      expect((await resolution()).timezone).toBe(EAST);
      expect(at).toContain('sys_setting UTC');
      expect(at).toContain('zone_note UTC');
    }, 20_000);
  });
});
