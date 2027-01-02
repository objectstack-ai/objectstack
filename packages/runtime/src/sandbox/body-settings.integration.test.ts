// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.settings.read` (capability `settings.read`): a hook, an action and a job
 * body read the settings their own package declares, as the organization the
 * HOST resolved set them.
 *
 * Measured in composition: a real `ObjectQL` on SQLite (one connection), the
 * real settings service under the `isolated` posture, the real body runners and
 * `QuickJSScriptRunner`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysPlatformSetting, SysSetting, SysSettingAudit } from '@objectstack/platform-objects/system';
import { SettingsService } from '@objectstack/service-settings';
import { appSettingsNamespace, defineAppSettings } from '@objectstack/spec/system';
import { RUNTIME_AUTHORED_APP_ID, actionBodyRunnerFactory, hookBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { configureJobWorkerEntry } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const TICKET = {
  name: 'bst_ticket',
  fields: {
    title: { type: 'text', name: 'title' },
    organization_id: { type: 'text', name: 'organization_id' },
    answer: { type: 'textarea', name: 'answer' },
  },
};
const OBJECTS = [TICKET, SysSetting, SysSettingAudit, SysPlatformSetting];
const ID = 'com.example.help';
const SETTINGS = defineAppSettings({
  label: 'Help Desk',
  specifiers: [
    { type: 'toggle', key: 'auto_close', label: 'Auto close', default: false },
    { type: 'number', key: 'auto_close_days', label: 'Days', default: 7, min: 1, max: 90, step: 1 },
  ],
});
const DEFAULTS = { auto_close: false, auto_close_days: 7 };
const ann = { userId: 'usr_ann', tenantId: 'org_a', permissions: ['member'] };

/** What a body makes of the call: the answer, or what it can read off the refusal. */
const ask = (argument = ''): string => `
  try { return await ctx.settings.read(${argument}); }
  catch (e) { return { code: e.code, status: e.status, message: e.message }; }`;

describe('a script body reads the settings of its own app', () => {
  let engine: ObjectQL | undefined;
  afterEach(async () => {
    configureJobWorkerEntry(undefined);
    await engine?.destroy().catch(() => {});
    engine = undefined;
  });

  async function boot(posture: 'isolated' | 'single' = 'isolated') {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const e = new ObjectQL();
    engine = e;
    e.registerDriver(driver as any, true);
    await e.init();
    e.setTenancyPostureProvider(() => posture);
    for (const o of OBJECTS) e.registry.registerObject(o as any);
    await driver.initObjects(OBJECTS.map((o) => e.registry.getObject(o.name)) as any);
    const settings = new SettingsService({ env: {} });
    settings.bindEngine(e as any, undefined, {
      tenancyPosture: async () => posture,
      ...(posture === 'single' ? { organization: async () => ({ kind: 'derived' as const, organizationId: 'org_a' }) } : {}),
    });
    settings.serveAppSettings(ID, SETTINGS);
    configureJobWorkerEntry('in-process');
    const opts = { ql: e, appId: ID, getService: (name: string) => (name === 'settings' ? settings : undefined) };
    const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000, actionTimeoutMs: 10_000 });
    const body = (source: string, capabilities = ['settings.read', 'api.read', 'api.write', 'api.transaction']) => ({ language: 'js', source, capabilities });
    return {
      e, settings,
      save: (organization: string, values: Record<string, unknown>) =>
        settings.setMany(appSettingsNamespace(ID), values, { tenantId: organization }),
      async action(source: string, context: Record<string, unknown> = ann, more: Record<string, unknown> = {}, capabilities?: string[], binding?: { overrideOf?: string }): Promise<any> {
        const handler = actionBodyRunnerFactory(runner, { ...opts, ...more } as any)({ name: 'close', object: 'bst_ticket', type: 'script', body: body(source, capabilities) } as any, binding)!;
        return handler({ object: 'bst_ticket', params: {}, user: { id: context.userId }, executionContext: { ...context, isSystem: true } } as any);
      },
      /** A job's answer is no value of its run, so the body stores it. */
      async job(organization: string | undefined): Promise<any> {
        const source = `const answer = await (async () => {${ask()}})();
          await ctx.api.object('bst_ticket').insert({ title: 'job', organization_id: '${organization ?? 'org_none'}', answer: JSON.stringify(answer) });`;
        await jobBodyRunnerFactory(runner, opts as any)({ name: 'nightly', organization, body: body(source) } as any)!({} as any);
        const [row] = (await e.find('bst_ticket', { where: { title: 'job' } }, { context: { isSystem: true } })) as Array<{ answer: string }>;
        return JSON.parse(row!.answer);
      },
      hook(events: string[], more: Record<string, unknown> = {}): any[] {
        const answers: any[] = [];
        const bound = bindHooksToEngine(e, [{
          name: 'on_ticket', object: 'bst_ticket', events,
          body: body(`ctx.log.info('answer', { answer: await (async () => {${ask()}})() });`, ['settings.read', 'log']), ...more,
        } as any], {
          packageId: ID,
          bodyRunner: hookBodyRunnerFactory(runner, {
            ...opts,
            logger: { info: (_m: string, meta: any) => { if (meta?.answer) answers.push(meta.answer); }, debug() {}, warn() {}, error() {} },
          } as any),
        });
        expect(bound.errors).toEqual([]);
        return answers;
      },
    };
  }

  it('an action, a hook and a job each get the values of their organization, and the defaults where nobody saved one', async () => {
    const t = await boot();
    await t.save('org_a', { auto_close: true, auto_close_days: 21 });
    await t.save('org_b', { auto_close_days: 3 });
    const a = { auto_close: true, auto_close_days: 21 };
    const b = { auto_close: false, auto_close_days: 3 };
    expect(await t.action(ask())).toEqual(a);
    expect(await t.action(ask(), { userId: 'usr_bob', tenantId: 'org_b' })).toEqual(b);
    expect(await t.action(ask(), { userId: 'usr_cy', tenantId: 'org_c' })).toEqual(DEFAULTS);
    expect(await t.job('org_b')).toEqual(b);
    // A hook reads the record's own organization: a system write names none of its own.
    const answers = t.hook(['afterInsert', 'beforeUpdate']);
    const row = (await t.e.insert('bst_ticket', { title: 'x', organization_id: 'org_b' }, { context: { isSystem: true } } as any)) as { id: string };
    await t.e.update('bst_ticket', { id: row.id, title: 'y' }, { context: { isSystem: true } } as any);
    expect(answers).toEqual([b, b]);
  });

  it('a customized action reads the settings of the app whose action it replaces', async () => {
    const t = await boot();
    await t.save('org_a', { auto_close_days: 21 });
    expect(await t.action(ask(), ann, { appId: RUNTIME_AUTHORED_APP_ID }, undefined, { overrideOf: ID })).toEqual({ auto_close: false, auto_close_days: 21 });
  });

  it('a call for no organization is refused, never answered with the defaults', async () => {
    const t = await boot();
    const refusal = { code: 'VALIDATION_ERROR', status: 400, message: expect.stringContaining('belongs to none') };
    expect(await t.job(undefined)).toMatchObject(refusal);
    const answers = t.hook(['afterInsert'], { batch: true });
    await t.e.insert('bst_ticket', ['org_a', 'org_b'].map((organization_id) => ({ title: 'x', organization_id })), { context: { isSystem: true } } as any);
    expect(answers).toEqual([expect.objectContaining(refusal)]);
  });

  it('with one organization, a job that declares none reads its values', async () => {
    const t = await boot('single');
    await t.save('org_a', { auto_close_days: 21 });
    expect(await t.job(undefined)).toEqual({ auto_close: false, auto_close_days: 21 });
  });

  it('a body reads its own package only, and cannot name another or an organization', async () => {
    const t = await boot();
    for (const argument of ["'com.example.crm'", "{ organizationId: 'org_b' }"]) {
      expect(await t.action(ask(argument))).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('takes no argument') });
    }
    // A module of the app has a page of its own, or none.
    expect(await t.action(ask(), ann, { originPackageId: 'com.example.help.module' })).toMatchObject({
      code: 'RESOURCE_NOT_FOUND', status: 404, message: expect.stringContaining('com.example.help.module'),
    });
    expect(await t.action(ask(), ann, { appId: RUNTIME_AUTHORED_APP_ID })).toMatchObject({
      code: 'VALIDATION_ERROR', message: expect.stringContaining('belongs to no installed app'),
    });
  });

  it('a body without the capability is refused, and a host without the service says so', async () => {
    const t = await boot();
    await expect(t.action('return await ctx.settings.read();', ann, {}, ['api.read'])).rejects.toMatchObject({
      code: 'INSUFFICIENT_PRIVILEGES', status: 403,
      message: expect.stringContaining("capability 'settings.read' not granted to action 'close' (called ctx.settings.read)"),
    });
    expect(await t.action(ask(), ann, { getService: undefined })).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
  });

  it('in a write inside a transaction it reads; where it could only wait it is refused at once', async () => {
    const t = await boot();
    const answers = t.hook(['beforeInsert']);
    await t.e.transaction(async (trx: any) => { await t.e.insert('bst_ticket', { title: 'x' }, { context: trx } as any); }, ann);
    expect(answers).toEqual([DEFAULTS]);

    expect(await t.action(`return await ctx.api.transaction(async () => {${ask()}});`)).toMatchObject({
      code: 'RESOURCE_CONFLICT', status: 409, message: expect.stringContaining('Call it before the transaction starts'),
    });
    const held = await t.e.createContext(ann as any).beginTransaction();
    const beside = await t.action(ask(), { ...ann, transaction: held!.handle });
    await t.e.createContext(ann as any).rollbackTransaction(held!.handle);
    expect(beside).toMatchObject({ code: 'RESOURCE_CONFLICT', message: expect.stringContaining('cannot join') });

    const everywhere = t.hook(['beforeFind'], { name: 'on_any', object: '*' });
    await t.e.find('sys_setting', {}, { context: { isSystem: true } });
    expect(everywhere).toEqual([expect.objectContaining({ code: 'RESOURCE_CONFLICT', message: expect.stringContaining('wait for itself') })]);
  });
});
