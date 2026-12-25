// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44419, ADR-0053 D-D1 item 16] A record written by a job, by a hook under a
 * system write and by a signed-in person in the same minute carries the same
 * day: in a default, in a formula, in a dated autonumber, and to the rule and
 * the hook condition that judge it.
 *
 * Measured in composition: a real `ObjectQL` on a real SQLite driver, the real
 * `SettingsService` over it, the engine's zone step as `ObjectQLPlugin` wires
 * it, the real job binder and the real `QuickJSScriptRunner` on its worker
 * thread. The clock is not moved: each case runs in a zone at one end of the
 * calendar, and at least one end is on another day than UTC at any moment.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, ObjectQLPlugin, bindHooksToEngine } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysPlatformSetting, SysPlatformSettingAudit, SysSetting, SysSettingAudit } from '@objectstack/platform-objects/system';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SettingsService, builtinSettingsManifests } from '@objectstack/service-settings';
import { build, type Options } from 'tsup';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { jobBodyRunnerFactory } from './body-runner.js';
import { configureJobWorkerEntry } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const EAST = 'Pacific/Kiritimati'; // UTC+14
const WEST = 'Pacific/Pago_Pago'; // UTC-11
const ORG = 'org_day_a';
const ctx = (context: Record<string, unknown>) => context as unknown as ExecutionContext;
const cel = (source: string) => ({ dialect: 'cel', source });

const DOC = {
  name: 'day_doc',
  fields: {
    title: { type: 'text', name: 'title' },
    day: { type: 'text', name: 'day', defaultValue: cel('isoDate(today())') },
    due: { type: 'date', name: 'due', defaultValue: cel('today()') },
    shown: { type: 'formula', name: 'shown', returnType: 'text', expression: cel('isoDate(today())') },
    no: { type: 'autonumber', name: 'no', autonumberFormat: 'D{YYYYMMDD}-{000}' },
  },
};
/** Its rule refuses any other day than the one `today()` names; nothing else in it names a day. */
const RULED = {
  name: 'day_ruled',
  fields: { on: { type: 'date', name: 'on' } },
  validations: [{ name: 'only_today', type: 'script', severity: 'error', message: 'Not today.', condition: cel('record.on != today()') }],
};
/** Names no day anywhere. */
const PLAIN = { name: 'day_plain', fields: { title: { type: 'text', name: 'title' } } };
/** A stored text of the header is computed from the roll-up of its lines and names a day; the lines name none. */
const HEADER = {
  name: 'day_header',
  fields: {
    title: { type: 'text', name: 'title' },
    lines: { type: 'summary', name: 'lines', summaryOperations: { object: 'day_line', function: 'count', relationshipField: 'header' } },
    stamp: { type: 'text', name: 'stamp', expression: cel("string(record.lines) + ' on ' + isoDate(today())") },
  },
};
/** Its rule refuses a line that names another text than the header holds when the line is judged. */
const LINE = {
  name: 'day_line',
  fields: { header: { type: 'lookup', name: 'header', reference: 'day_header' }, saw: { type: 'text', name: 'saw' } },
  validations: [{ name: 'reads_stamp', type: 'script', severity: 'error', message: 'Another stamp.', condition: cel("record.saw != '' && record.saw != record.header.stamp") }],
};

const dayIn = (timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

let workdir: string;
beforeAll(async () => {
  workdir = mkdtempSync(fileURLToPath(new URL('../../node_modules/.system-write-day-test-', import.meta.url)));
  const { jobWorkerConfig } = (await import(new URL('../../tsup.config.ts', import.meta.url).href)) as { jobWorkerConfig: Options };
  await build({ ...jobWorkerConfig, outDir: workdir, format: ['esm'], sourcemap: false, config: false, silent: true });
}, 60_000);
afterAll(() => rmSync(workdir, { recursive: true, force: true }));

describe('the day a system write names', () => {
  let engine: ObjectQL;
  let settings: SettingsService;
  let dir: string;

  beforeEach(async () => {
    configureJobWorkerEntry({ url: pathToFileURL(join(workdir, 'quickjs-job-worker.js')) });
    dir = mkdtempSync(join(tmpdir(), 'os-system-write-day-'));
    engine = new ObjectQL();
    // The plugin's `init` is what gives the engine its zone step.
    await new ObjectQLPlugin(engine).init(pluginContext());
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true }), true);
    await engine.init();
    for (const object of [DOC, RULED, PLAIN, HEADER, LINE, SysOrganization, SysSetting, SysSettingAudit, SysPlatformSetting, SysPlatformSettingAudit]) {
      engine.registry.registerObject(object as any, 'day');
    }
    await engine.syncSchemas();
    settings = new SettingsService({ engine: engine as any, env: {} });
    settings.registerManifest(builtinSettingsManifests.find((m) => m.namespace === 'localization')!);
  });
  afterEach(async () => {
    configureJobWorkerEntry(undefined);
    await engine.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  function pluginContext(): any {
    const services = new Map<string, unknown>();
    const logger = { info() {}, warn() {}, error() {}, debug() {} };
    return {
      logger,
      registerService: (name: string, service: unknown) => { services.set(name, service); },
      replaceService: (name: string, service: unknown) => { services.set(name, service); },
      getService: (name: string) => {
        if (name === 'settings') return settings;
        if (services.has(name)) return services.get(name);
        throw new Error(`no service '${name}'`);
      },
      getServices: () => services,
      hook() {}, async trigger() {}, getKernel: () => ({}),
    };
  }

  const setZone = (timezone: string, organizationId = ORG): Promise<unknown> =>
    settings.set('localization', 'timezone', timezone, { tenantId: organizationId });
  const person = () => ctx({ userId: 'u_1', tenantId: ORG });
  const system = () => ctx({ isSystem: true, tenantId: ORG });
  const read = async (title: string): Promise<any> => engine.findOne('day_doc', { where: { title }, context: system() });
  /** The day of each of the four places, one spelling. */
  const days = (row: any) => ({
    default: row.day, date: String(row.due).slice(0, 10), formula: row.shown,
    autonumber: String(row.no).replace(/^D(\d{4})(\d\d)(\d\d)-\d+$/, '$1-$2-$3'),
  });
  const all = (day: string) => ({ default: day, date: day, formula: day, autonumber: day });

  it.each([['east', EAST], ['west', WEST]])('is the organization\'s, %s of UTC, for a job, a hook under a system write and a person', async (_side, zone) => {
    await setZone(zone);
    const expected = all(dayIn(zone));

    expect(days(await engine.insert('day_doc', { title: 'person' }, { context: person() }))).toEqual(expected);
    expect(days(await engine.insert('day_doc', { title: 'system' }, { context: system() }))).toEqual(expected);
    expect(days(await read('system'))).toEqual(expected);

    await jobBodyRunnerFactory(new QuickJSScriptRunner(), {
      ql: engine, appId: 'day', getService: (name: string) => { if (name === 'settings') return settings; throw new Error(name); },
    } as any)({
      name: 'day_job', organization: ORG,
      body: { language: 'js', source: `await ctx.api.object('day_doc').insert({ title: 'job' });`, capabilities: ['api.write'] },
    })!({ jobId: 'run_1' } as any);
    expect(days(await read('job'))).toEqual(expected);

    bindHooksToEngine(engine, [{
      name: 'day_hook', object: 'day_plain', events: ['afterInsert'],
      handler: async (ctx: any) => { await ctx.api.object('day_doc').insert({ title: 'hook' }); },
    } as any], { packageId: 'day' });
    await engine.insert('day_plain', { title: 'x' }, { context: system() });
    expect(days(await read('hook'))).toEqual(expected);
  }, 60_000);

  it.each([['east', EAST], ['west', WEST]])('is the one a rule and a hook condition judge by, %s of UTC', async (_side, zone) => {
    await setZone(zone);
    const today = dayIn(zone);
    const fired: string[] = [];
    bindHooksToEngine(engine, [{
      name: 'day_condition', object: 'day_plain', events: ['beforeInsert'], condition: cel(`isoDate(today()) == '${today}'`),
      handler: async () => { fired.push('fired'); },
    } as any], { packageId: 'day' });
    for (const context of [person(), system()]) {
      await expect(engine.insert('day_ruled', { on: today }, { context })).resolves.toBeDefined();
      await expect(engine.insert('day_ruled', { on: '2020-01-01' }, { context })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await engine.insert('day_plain', { title: 'x' }, { context });
    }
    expect(fired).toEqual(['fired', 'fired']);
  }, 30_000);

  it.each([['east', EAST], ['west', WEST]])('is the one a rule reads on a header the same call moves, and the one that header is stored with, %s of UTC', async (_side, zone) => {
    await setZone(zone);
    const stamp = (n: number) => `${n} on ${dayIn(zone)}`;
    const header: any = await engine.insert('day_header', { title: 'h' }, { context: system() });
    // The second line is judged against the header as the first line leaves it.
    await engine.insert('day_line', [{ header: header.id, saw: '' }, { header: header.id, saw: stamp(1) }], { context: system() });
    expect((await engine.findOne('day_header', { where: { id: header.id }, context: system() }) as any).stamp).toBe(stamp(2));
    await expect(engine.insert('day_line', [{ header: header.id, saw: '' }, { header: header.id, saw: 'x' }], { context: system() }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('stays UTC for an anonymous write, and keeps a zone the context names', async () => {
    await setZone(WEST);
    expect(days(await engine.insert('day_doc', { title: 'a' }, { context: ctx({ tenantId: ORG }) }))).toEqual(all(dayIn('UTC')));
    expect(days(await engine.insert('day_doc', { title: 'b' }, { context: ctx({ ...system(), timezone: EAST }) }))).toEqual(all(dayIn(EAST)));
  });

  it('reads no setting where the object names no day, and one for many writes where it does', async () => {
    await setZone(WEST);
    const reads = vi.spyOn(settings, 'getMany');
    await engine.insert('day_plain', { title: 'x' }, { context: system() });
    await engine.find('day_plain', { context: system() });
    expect(reads).toHaveBeenCalledTimes(0);
    for (let i = 0; i < 3; i++) await engine.insert('day_doc', { title: `n${i}` }, { context: system() });
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('a hook on every object, which reads an object that names a day while the zone is read, does not hang it', async () => {
    await setZone(WEST);
    const during: string[] = [];
    bindHooksToEngine(engine, [{
      name: 'day_every', object: '*', events: ['afterFind'],
      handler: async (ctx: any) => { if (ctx.object !== 'day_doc') { during.push(ctx.object); await ctx.api.object('day_doc').find({}); } },
    } as any], { packageId: 'day' });
    expect(days(await engine.insert('day_doc', { title: 'x' }, { context: system() }))).toEqual(all(dayIn(WEST)));
    expect(during).toContain('sys_setting');
    await setZone(EAST, 'org_day_b');
    const other = ctx({ isSystem: true, tenantId: 'org_day_b' });
    expect(days(await engine.insert('day_doc', { title: 'y' }, { context: other }))).toEqual(all(dayIn(EAST)));
  }, 10_000);

  it('is read inside the transaction a system write stands in', async () => {
    await setZone(WEST);
    const row = await engine.transaction((context: any) => engine.insert('day_doc', { title: 'tx' }, { context }), system());
    expect(days(row)).toEqual(all(dayIn(WEST)));
  });

  // A SQLite file has one connection: what a transaction waits for must never
  // wait for the transaction's own connection.
  it('is read by a transaction on its own connection, while a caller outside it waits for that connection to read the same zone', async () => {
    await setZone(WEST);
    let outside: Promise<unknown> | undefined;
    const row = await engine.transaction(async (context: any) => {
      await engine.insert('day_plain', { title: 'open' }, { context });
      outside = engine.runOutsideOpenUnits(() => engine.insert('day_doc', { title: 'outside' }, { context: system() }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      return engine.insert('day_doc', { title: 'inside' }, { context });
    }, system());
    expect(days(row)).toEqual(all(dayIn(WEST)));
    expect(days(await outside)).toEqual(all(dayIn(WEST)));
  }, 10_000);
});
