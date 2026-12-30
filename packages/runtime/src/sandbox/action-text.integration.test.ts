// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34374 PR2, ruling 6913660232 option B, parameter 7] A sentence an ACTION
 * writes into a record for people to read is written in the ORGANIZATION's
 * language — the action half of what `hook-text.integration.test.ts` pins for
 * hooks.
 *
 * The action declares it (`ActionSchema.texts`) and its sandboxed body asks
 * for it by key — `await ctx.text('email_subject', { subject })` — and the
 * runtime answers the translation at the action's own address
 * (`objects.<object>._actions.<action>.texts.<key>.message`, or
 * `globalActions.<action>.texts.<key>.message` for an object-less action) in
 * the organization's language (the Localization setting somebody set, else the
 * app's `i18n.defaultLocale`; never the caller's), the declared sentence on a
 * miss, its holes filled after.
 *
 * The HotCRM shape the release record names: a `send_email` script action
 * that logs an activity titled `'Email: ' + subject`, here written
 * `ctx.text('email_subject', { subject })`. Same wiring as the hook pin: the
 * REAL `ObjectQL` + REAL `SqlDriver` (better-sqlite3) + REAL
 * `QuickJSScriptRunner` behind `actionBodyRunnerFactory`, the handler
 * registered and dispatched through the engine's own `registerAction` /
 * `executeAction`, with the REAL in-memory `i18n` service. Every assertion
 * lands on the activity row the action stored.
 */

import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysPlatformSetting, SysPlatformSettingAudit, SysSetting, SysSettingAudit } from '@objectstack/platform-objects/system';
import { SettingsService, builtinSettingsManifests } from '@objectstack/service-settings';
import type { DataEngineInsertOptions, EngineQueryOptions } from '@objectstack/spec/data';
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { hookRefusalI18nReader } from './hook-refusal-catalogue.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const CONTACT = { name: 'probe_text_contact', fields: { name: { type: 'text' } } };
const ACTIVITY = { name: 'probe_text_activity', fields: { subject: { type: 'text' }, related_id: { type: 'text' } } };

const ACTION_NAME = 'send_email';
const GLOBAL_KEY = 'global';
const EN = 'Email: {{ subject }}';
const ZH = '邮件：{{ subject }}';
const JA = 'メール：{{ subject }}';

/** The HotCRM body, its `'Email: ' + subject` written as a declared text asked for by key. */
const BODY_SOURCE = `
  var key = input.key || 'email_subject';
  var line = await ctx.text(key, { subject: input.subject });
  await ctx.api.object('${ACTIVITY.name}').insert({ subject: line, related_id: input.recordId || null });
  return { subject: line };
`;

const TEXTS = { email_subject: { message: EN, params: ['subject'] } };

const SYSTEM_READ: EngineQueryOptions = { context: { isSystem: true } };

/** What the `settings` service answers for `localization.locale`. */
type SettingsAnswer = { value?: unknown; source?: string } | (() => never);

interface StackOptions {
  /** The app's declared `i18n.defaultLocale`. */
  defaultLocale?: string;
  /** Translation bundles by locale. */
  bundles?: Record<string, Record<string, unknown>>;
  /** What the settings service answers; absent ⇒ the host has no settings service. */
  settings?: SettingsAnswer;
  /** Per-organization Localization answers, as a real settings store scopes them: an unscoped or other-organization read gets the `source: 'default'` placeholder. */
  orgSettings?: Record<string, { value: unknown; source: string }>;
  /** The action is object-less (`globalActions`) rather than bound to the contact object. */
  objectLess?: boolean;
  /** The action's declared texts; absent ⇒ {@link TEXTS}, `null` ⇒ none declared. */
  texts?: Record<string, unknown> | null;
  /** Collects every `logger.warn` line the runtime writes. */
  warnings?: string[];
}

/** A bundle carrying `sentence` at the bound address and `globalSentence` at the object-less one. */
function bundle(sentence: string | undefined, globalSentence?: string) {
  return {
    ...(sentence !== undefined
      ? { objects: { [CONTACT.name]: { _actions: { [ACTION_NAME]: { texts: { email_subject: { message: sentence } } } } } } }
      : {}),
    ...(globalSentence !== undefined
      ? { globalActions: { [ACTION_NAME]: { texts: { email_subject: { message: globalSentence } } } } }
      : {}),
  };
}

describe('#34374 PR2 — a script action writes its declared text in the organization\'s language (ctx.text)', () => {
  let engine: ObjectQL | null = null;
  let dir: string | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
  });

  async function reset(): Promise<void> {
    await engine?.destroy();
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
  }

  async function makeStack(options: StackOptions = {}) {
    dir = mkdtempSync(join(tmpdir(), 'os-34374-action-'));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    await driver.initObjects([CONTACT, ACTIVITY]);
    engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(CONTACT as any, 'probe');
    engine.registry.registerObject(ACTIVITY as any, 'probe');

    const i18n = createMemoryI18n();
    if (options.defaultLocale) i18n.setDefaultLocale(options.defaultLocale);
    for (const [locale, data] of Object.entries(options.bundles ?? {})) i18n.loadTranslations(locale, data);
    const asked: Array<{ tenantId?: string } | undefined> = [];
    const settings = options.settings === undefined && options.orgSettings === undefined ? undefined : {
      async get(_ns: string, _key: string, ctx?: { tenantId?: string }) {
        asked.push(ctx);
        if (options.orgSettings) {
          const scoped = ctx?.tenantId ? options.orgSettings[ctx.tenantId] : undefined;
          return scoped ?? { value: 'en-US', source: 'default' };
        }
        const answer = options.settings!;
        if (typeof answer === 'function') answer();
        return answer as { value?: unknown; source?: string };
      },
    };
    const services: Record<string, unknown> = { i18n, ...(settings ? { settings } : {}) };
    const getService = (name: string): unknown => {
      if (name in services) return services[name];
      throw new Error(`service '${name}' not registered`);
    };
    const logger = {
      debug: () => {}, info: () => {}, error: () => {},
      warn: (...args: unknown[]) => { options.warnings?.push(args.map(String).join(' ')); },
    };

    const texts = options.texts === undefined ? TEXTS : options.texts ?? undefined;
    const action = {
      name: ACTION_NAME,
      type: 'script',
      ...(options.objectLess ? {} : { objectName: CONTACT.name, object: CONTACT.name }),
      body: { language: 'js', source: BODY_SOURCE, capabilities: ['api.read', 'api.write'] },
      ...(texts ? { texts } : {}),
    };
    const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), {
      ql: engine, appId: 'probe', logger, i18n: hookRefusalI18nReader({ getService: getService as never }), getService,
    })(action);
    expect(handler, 'the action body must bind').toBeTypeOf('function');
    const objectKey = options.objectLess ? GLOBAL_KEY : CONTACT.name;
    engine.registerAction(objectKey, ACTION_NAME, handler!, 'probe');
    return { engine, asked, objectKey };
  }

  /**
   * Run the action as a caller whose own language is en-US, in organization
   * `org_a` — the context the REST and MCP action doors hand a handler
   * (`buildActionSession`: `session.organizationId` from the caller's
   * `tenantId`) — and answer the stored activity subjects. The
   * `ObjectRepository.execute` door, which passes no `session`, has its own case.
   */
  async function sendEmail(
    stack: { engine: ObjectQL; objectKey: string },
    params: { subject: string; key?: string },
  ): Promise<string[]> {
    const executionContext = { userId: 'u_probe', tenantId: 'org_a', locale: 'en-US' };
    await stack.engine.executeAction(stack.objectKey, ACTION_NAME, {
      params: { ...params, recordId: 'c1' },
      session: { userId: 'u_probe', organizationId: 'org_a' },
      executionContext,
    });
    const rows: any[] = await stack.engine.find(ACTIVITY.name, SYSTEM_READ);
    return rows.map((r) => r.subject);
  }

  it('writes the app default language\'s translation at the bound address for an en-US caller, holes filled; CONTROL: the globalActions sentence is not read', async () => {
    const stack = await makeStack({
      defaultLocale: 'zh-CN',
      bundles: { 'zh-CN': bundle(ZH, '（全局）邮件：{{ subject }}'), 'en-US': bundle('EN-US VARIANT {{ subject }}') },
    });
    expect(await sendEmail(stack, { subject: 'Q3 renewal' })).toEqual(['邮件：Q3 renewal']);
  }, 30000);

  it('an object-less action reads `globalActions.<action>.texts.<key>.message`; CONTROL: an object\'s sentence is not read', async () => {
    const stack = await makeStack({
      objectLess: true,
      defaultLocale: 'zh-CN',
      bundles: { 'zh-CN': bundle('（对象）邮件：{{ subject }}', ZH) },
    });
    expect(await sendEmail(stack, { subject: 'Q3 renewal' })).toEqual(['邮件：Q3 renewal']);
  }, 30000);

  it('writes the language somebody SET in Localization, asked for the caller\'s organization; CONTROL: the default placeholder does not count', async () => {
    const bundles = { 'zh-CN': bundle(ZH), 'ja-JP': bundle(JA) };
    const set = await makeStack({ defaultLocale: 'zh-CN', bundles, settings: { value: 'ja-JP', source: 'organization' } });
    expect(await sendEmail(set, { subject: 'Q3 renewal' })).toEqual(['メール：Q3 renewal']);
    expect(set.asked).toContainEqual({ tenantId: 'org_a' });
    await reset();

    const placeholder = await makeStack({ defaultLocale: 'zh-CN', bundles, settings: { value: 'en-US', source: 'default' } });
    expect(await sendEmail(placeholder, { subject: 'Q3 renewal' })).toEqual(['邮件：Q3 renewal']);
  }, 30000);

  it('through repo.execute (tenantId, no session) writes the language SET in Localization for the caller\'s organization', async () => {
    // `ObjectRepository.execute` hands the handler the caller's `tenantId` and
    // an elevated `executionContext`, but no `session`: the organization is read
    // off the body's own door caller (`executionContext.tenantId` first).
    const stack = await makeStack({
      defaultLocale: 'zh-CN',
      bundles: { 'zh-CN': bundle(ZH), 'ja-JP': bundle(JA) },
      orgSettings: { org_a: { value: 'ja-JP', source: 'organization' } },
    });
    await stack.engine
      .createContext({ userId: 'u_probe', tenantId: 'org_a' })
      .object(CONTACT.name)
      .execute(ACTION_NAME, { params: { subject: 'Q3 renewal', recordId: 'c1' } });
    const rows: any[] = await stack.engine.find(ACTIVITY.name, SYSTEM_READ);
    expect(rows.map((r) => r.subject)).toEqual(['メール：Q3 renewal']);
    expect(stack.asked).toContainEqual({ tenantId: 'org_a' });
  }, 30000);

  it('writes the declared sentence, holes filled, when the organization\'s language has no translation — and the action goes on', async () => {
    const stack = await makeStack({ defaultLocale: 'fr-FR', bundles: { 'zh-CN': bundle(ZH) } });
    expect(await sendEmail(stack, { subject: 'Q3 renewal' })).toEqual(['Email: Q3 renewal']);
  }, 30000);

  it('writes the declared sentence, filled, when the translation\'s holes do not render — never the braces; CONTROL: a translation that renders is written', async () => {
    const warnings: string[] = [];
    const broken = await makeStack({ defaultLocale: 'zh-CN', bundles: { 'zh-CN': bundle('邮件：{{ subject | shout }}') }, warnings });
    expect(await sendEmail(broken, { subject: 'Q3 renewal' })).toEqual(['Email: Q3 renewal']);
    expect(warnings.some((w) => w.includes(`action '${ACTION_NAME}': the zh-CN translation of its text 'email_subject' did not render`)
      && w.includes('so the declared text is written'))).toBe(true);
    await reset();

    const control = await makeStack({ defaultLocale: 'zh-CN', bundles: { 'zh-CN': bundle('邮件：{{ subject | upper }}') } });
    expect(await sendEmail(control, { subject: 'Q3 renewal' })).toEqual(['邮件：Q3 RENEWAL']);
  }, 30000);

  it('answers an unregistered Localization setting as not set (the app default writes); any other settings failure refuses the action with nothing written', async () => {
    const unregistered = await makeStack({
      defaultLocale: 'zh-CN', bundles: { 'zh-CN': bundle(ZH) },
      settings: () => { throw Object.assign(new Error('unknown key'), { code: 'SETTINGS_UNKNOWN_KEY' }); },
    });
    expect(await sendEmail(unregistered, { subject: 'Q3 renewal' })).toEqual(['邮件：Q3 renewal']);
    await reset();

    const broken = await makeStack({
      defaultLocale: 'zh-CN', bundles: { 'zh-CN': bundle(ZH) },
      settings: () => { throw Object.assign(new Error('settings store unavailable'), { code: 'SETTINGS_STORE_UNAVAILABLE' }); },
    });
    await expect(sendEmail(broken, { subject: 'Q3 renewal' })).rejects.toThrow(/settings store unavailable/);
    expect(await broken.engine.find(ACTIVITY.name, SYSTEM_READ)).toEqual([]);
  }, 30000);

  it('refuses a key the action does not declare, naming the action and the key, with nothing written', async () => {
    const stack = await makeStack({ defaultLocale: 'zh-CN', bundles: { 'zh-CN': bundle(ZH) } });
    await expect(sendEmail(stack, { subject: 'Q3 renewal', key: 'email_body' })).rejects.toThrow(
      /action 'send_email' asked for text 'email_body'.*declared: 'email_subject'/,
    );
    expect(await stack.engine.find(ACTIVITY.name, SYSTEM_READ)).toEqual([]);
  }, 30000);

  it('refuses ctx.text on an action that declares no texts, naming none declared', async () => {
    const stack = await makeStack({ defaultLocale: 'zh-CN', texts: null });
    await expect(sendEmail(stack, { subject: 'Q3 renewal' })).rejects.toThrow(
      /action 'send_email' asked for text 'email_subject'.*declared: none/,
    );
  }, 30000);
});

/**
 * [#45011] A body that opens a transaction of its own and asks for a declared
 * text inside it answers, also when every connection of the pool is taken by
 * bodies doing the same.
 *
 * The Localization setting is read from the database, and the transaction a
 * body opens is never published to the engine's ambient store, so a read made
 * from inside it asks the pool for a second connection. SQLite has one
 * connection, so one caller waited for itself; on PostgreSQL as many callers as
 * the pool holds waited for each other. The language is therefore read before
 * such a body starts.
 *
 * The REAL `SettingsService` over the engine's own tables here: the stand-in
 * settings above touch no database and could not wait for a connection.
 */
const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const TX_DATABASES = PG_URL ? (['sqlite', 'pg'] as const) : (['sqlite'] as const);
const TX_ORG = 'org_text_tx';
const TX_POOL = 3;
/** What a body that waits for a connection is stopped at; one that answers needs a small part of it. */
const TX_TIMEOUT_MS = 8_000;
const TX_BODY = `
  await ctx.api.transaction(async (tx) => {
    var line = await ctx.text('email_subject', { subject: SUBJECT });
    await tx.object('${ACTIVITY.name}').insert({ subject: line });
  });
`;

it.skipIf(PG_URL)('ctx.text inside ctx.api.transaction is not covered on PostgreSQL here: OS_TEST_POSTGRES_URL names no server', () => {});

describe.each(TX_DATABASES)('#45011 — ctx.text inside the transaction a body opened, %s', (database) => {
  let engine: ObjectQL;
  let driver: SqlDriver;
  let settings: SettingsService;
  let dir: string;
  let schema: string;
  /** Set: the next Localization reads fail with it. */
  let settingsFailure: Error | undefined;
  /** Set: the Localization reads wait for it. */
  let settingsHeld: Promise<void> | undefined;
  /** The keys the settings service was asked for. */
  let reads: string[];

  const asAdmin = async (sql: string): Promise<void> => {
    const admin = new SqlDriver({ client: 'pg', connection: PG_URL } as any);
    try { await admin.getKnex().raw(sql, [schema]); } finally { await admin.disconnect(); }
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-45011-'));
    schema = `text_tx_${process.pid}_${Date.now()}`;
    if (database === 'pg') await asAdmin('create schema ??');
    driver = database === 'pg'
      ? new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [schema], pool: { min: 0, max: TX_POOL } } as any)
      : new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of [CONTACT, ACTIVITY, SysOrganization, SysSetting, SysSettingAudit, SysPlatformSetting, SysPlatformSettingAudit]) {
      engine.registry.registerObject(object as any, 'probe');
    }
    await engine.syncSchemas();
    settings = new SettingsService({ engine: engine as any, env: {} });
    settings.registerManifest(builtinSettingsManifests.find((m) => m.namespace === 'localization')!);
    await settings.set('localization', 'locale', 'zh-CN', { tenantId: TX_ORG });
    settingsFailure = undefined;
    settingsHeld = undefined;
    reads = [];
  });

  afterEach(async () => {
    await engine.destroy();
    if (database === 'pg') await asAdmin('drop schema ?? cascade');
    rmSync(dir, { recursive: true, force: true });
  });

  function options() {
    const i18n = createMemoryI18n();
    i18n.setDefaultLocale('en-US');
    i18n.loadTranslations('zh-CN', { ...bundle(ZH), hooks: { [ACTION_NAME]: { texts: { email_subject: { message: ZH } } } } });
    const door = {
      get: async (...args: Parameters<SettingsService['get']>) => {
        reads.push(args[1]);
        // A read that sets off another would never end: stop it, and the count tells.
        if (reads.length > 20) throw new Error('the settings read sets off itself');
        await settingsHeld;
        if (settingsFailure) throw settingsFailure;
        return settings.get(...args);
      },
    };
    const getService = (name: string): unknown => {
      if (name === 'i18n') return i18n;
      if (name === 'settings') return door;
      throw new Error(`service '${name}' not registered`);
    };
    return { ql: engine, appId: 'probe', i18n: hookRefusalI18nReader({ getService: getService as never }), getService };
  }

  // Zone and currency named, as a signed-in request names them, so `reads` counts the language alone.
  const executionContext = { userId: 'u_probe', tenantId: TX_ORG, timezone: 'UTC', currency: 'CNY' };
  const asCaller: DataEngineInsertOptions & EngineQueryOptions = { context: executionContext };

  function action(source: string, capabilities = ['api.read', 'api.write', 'api.transaction'], texts: object = TEXTS, locale?: string) {
    const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), options())({
      name: ACTION_NAME, type: 'script', objectName: CONTACT.name, object: CONTACT.name, texts,
      body: { language: 'js', source, capabilities, timeoutMs: TX_TIMEOUT_MS },
    })!;
    return (subject: string): Promise<unknown> => handler({ params: { subject }, executionContext: { ...executionContext, ...(locale ? { locale } : {}) } });
  }

  const subjects = async (): Promise<string[]> =>
    ((await engine.find(ACTIVITY.name, SYSTEM_READ)) as any[]).map((row) => row.subject).sort();
  const connectionsHeld = (): number => (driver.getKnex() as any).client.pool.numUsed();

  it('one caller answers, in the organization\'s language', async () => {
    await action(TX_BODY.replace('SUBJECT', 'input.subject'))('one');
    expect(await subjects()).toEqual(['邮件：one']);
    expect(connectionsHeld()).toBe(0);
  }, 30_000);

  it('one caller more than the pool holds: all of them answer', async () => {
    const run = action(TX_BODY.replace('SUBJECT', 'input.subject'));
    const callers = Array.from({ length: (database === 'pg' ? TX_POOL : 1) + 1 }, (_, i) => `c${i}`);
    await Promise.all(callers.map((caller) => run(caller)));
    expect(await subjects()).toEqual(callers.map((caller) => `邮件：${caller}`));
    expect(connectionsHeld()).toBe(0);
  }, 30_000);

  // [#47157] A text marked for the caller, asked for inside that transaction.
  it.each([
    ['the caller\'s language', 'en-US', 'Email: '],
    ['the organization\'s, on a run with no caller\'s language', undefined, '邮件：'],
  ])('a text marked for the caller answers there too, one caller more than the pool holds: %s', async (_language, locale, prefix) => {
    const marked = { email_subject: { ...TEXTS.email_subject, language: 'caller' } };
    const run = action(TX_BODY.replace('SUBJECT', 'input.subject'), undefined, marked, locale);
    const callers = Array.from({ length: (database === 'pg' ? TX_POOL : 1) + 1 }, (_, i) => `c${i}`);
    await Promise.all(callers.map((caller) => run(caller)));
    expect(await subjects()).toEqual(callers.map((caller) => `${prefix}${caller}`));
    expect(connectionsHeld()).toBe(0);
  }, 30_000);

  /** Bind a hook body that declares the text. */
  function bindHook(hook: Record<string, unknown>, source: string, capabilities: string[]): void {
    engine.setDefaultBodyRunner(hookBodyRunnerFactory(new QuickJSScriptRunner(), options()));
    bindHooksToEngine(engine, [{
      name: ACTION_NAME, object: CONTACT.name, texts: TEXTS, ...hook,
      body: { language: 'js', source, timeoutMs: TX_TIMEOUT_MS, capabilities },
    } as any], { packageId: 'probe' });
  }

  it('a hook body that opens a transaction of its own answers: a read runs it in none', async () => {
    await engine.insert(CONTACT.name, { name: 'seen' }, asCaller);
    bindHook({ events: ['afterFind'] }, TX_BODY.replace('SUBJECT', "'read'"), ['api.read', 'api.write', 'api.transaction']);
    await engine.find(CONTACT.name, asCaller);
    expect(await subjects()).toEqual(['邮件：read']);
  }, 30_000);

  it('a hook whose time runs out while the language is read does not start its body', async () => {
    await engine.insert(CONTACT.name, { name: 'seen' }, asCaller);
    bindHook(
      { events: ['afterFind'], onError: 'log', timeoutMs: 50 },
      `await ctx.api.object('${ACTIVITY.name}').insert({ subject: 'late' });`,
      ['api.read', 'api.write', 'api.transaction'],
    );
    let letGo!: () => void;
    settingsHeld = new Promise((resolve) => { letGo = resolve; });
    await engine.find(CONTACT.name, asCaller);
    expect(reads).toEqual(['locale']);
    letGo();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await subjects()).toEqual([]);
  }, 30_000);

  it('a hook body inside the transaction an action opened answers for every caller: it reads in that transaction', async () => {
    // Not granted `api.transaction`, so its language is read when it asks.
    bindHook({ events: ['beforeInsert'] }, `ctx.input.name = await ctx.text('email_subject', { subject: ctx.input.name });`, ['api.read']);
    const run = action(`await ctx.api.transaction((tx) => tx.object('${CONTACT.name}').insert({ name: input.subject }));`);
    const callers = Array.from({ length: (database === 'pg' ? TX_POOL : 1) + 1 }, (_, i) => `c${i}`);
    await Promise.all(callers.map((caller) => run(caller)));
    const contacts = (await engine.find(CONTACT.name, SYSTEM_READ)) as any[];
    expect(contacts.map((row) => row.name).sort()).toEqual(callers.map((caller) => `邮件：${caller}`));
  }, 30_000);

  it('a hook on every object does not read the language under the settings read it fires on', async () => {
    bindHook({ object: '*', events: ['beforeFind'] }, `if (ctx.never) await ctx.text('email_subject', { subject: 'x' });`, ['api.read', 'api.transaction']);
    await engine.find(CONTACT.name, asCaller);
    // The contact's own read asked once; the settings tables' reads asked for nothing.
    expect(reads).toEqual(['locale']);
  }, 30_000);

  it('a setting that cannot be read is told at the ctx.text call: what the body did before it stands, and the body may catch it', async () => {
    settingsFailure = Object.assign(new Error('settings store unavailable'), { code: 'SETTINGS_STORE_UNAVAILABLE' });
    const caught = action(`
      await ctx.api.object('${ACTIVITY.name}').insert({ subject: 'before' });
      await ctx.api.transaction(async (tx) => {
        var line;
        try { line = await ctx.text('email_subject', { subject: input.subject }); } catch (e) { line = 'told: ' + e.message; }
        await tx.object('${ACTIVITY.name}').insert({ subject: line });
      });
    `);
    await caught('x');
    expect(await subjects()).toEqual(['before', expect.stringMatching(/^told: .*settings store unavailable/)]);

    await expect(action(`
      await ctx.api.object('${ACTIVITY.name}').insert({ subject: 'uncaught' });
      ${TX_BODY.replace('SUBJECT', 'input.subject')}
    `)('x')).rejects.toThrow(/settings store unavailable/);
    expect(await subjects()).toContain('uncaught');

    // A body that never asks is not told.
    await action(`await ctx.api.object('${ACTIVITY.name}').insert({ subject: 'silent' });`)('x');
    expect(await subjects()).toContain('silent');
  }, 30_000);

  it('a body that cannot open a transaction reads no setting it does not ask for', async () => {
    const source = `if (input.subject === 'ask') await ctx.text('email_subject', { subject: 'x' });`;
    await action(source, ['api.read', 'api.write'])('quiet');
    expect(reads).toEqual([]);
    await action(source, ['api.read', 'api.write'])('ask');
    expect(reads).toEqual(['locale']);
  }, 30_000);
});
