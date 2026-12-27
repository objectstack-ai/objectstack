// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45478] A job's query with a condition through a relation answers as the
 * same query in an action does, at any number of related records, when the
 * organization's time zone is not UTC.
 *
 * A job runs as the system, with no zone on its context. The engine gives it
 * the organization's where an object or a filter names a day, so the two reads
 * of one relation condition could be handed different driver options. The
 * condition was then answered by reading ids, which stops at 1,000.
 *
 * Measured in composition: a real `ObjectQL` with the zone step `ObjectQLPlugin`
 * wires, the real `SettingsService`, the real body runners, the job on its
 * worker thread, on SQLite and, where `OS_TEST_POSTGRES_URL` names a server, on
 * PostgreSQL. The clock stands on the 10th in UTC, still the 9th in New York.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { FilterCondition } from '@objectstack/spec/data';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysPlatformSetting, SysPlatformSettingAudit, SysSetting, SysSettingAudit } from '@objectstack/platform-objects/system';
import { SettingsService, builtinSettingsManifests } from '@objectstack/service-settings';
import { build, type Options } from 'tsup';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { actionBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { configureJobWorkerEntry } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const DATABASES = PG_URL ? (['sqlite', 'pg'] as const) : (['sqlite'] as const);
const ORG = 'org_ny';
const ZONE = 'America/New_York';
const NOW = '2026-03-10T02:30:00.000Z';
const PARENTS = 1100;

const parentObject = (name: string, more: object = {}) => ({
  name,
  fields: { stage: { name: 'stage', type: 'text' }, due: { name: 'due', type: 'date' }, at: { name: 'at', type: 'datetime' }, ...more },
});
const lineObject = (name: string, parent: string, more: object = {}) => ({
  name, fields: { parent: { name: 'parent', type: 'lookup', reference: parent }, ...more },
});
const formula = (name: string, returnType: string, source: string) =>
  ({ [name]: { name, type: 'formula', returnType, expression: { dialect: 'cel', source } } });
/** One parent without a day and one whose formula names one; `rel_line_day` names one itself. */
const OBJECTS = [
  parentObject('rel_order'),
  parentObject('rel_order_day', formula('overdue', 'boolean', 'record.due < today()')),
  lineObject('rel_line', 'rel_order'),
  lineObject('rel_line_of_day', 'rel_order_day'),
  lineObject('rel_line_day', 'rel_order', formula('read_on', 'text', 'isoDate(today())')),
];

it.skipIf(PG_URL)('a job\'s relation condition is not covered on PostgreSQL here: OS_TEST_POSTGRES_URL names no server', () => {});

describe.each(DATABASES)('#45478 — a condition through a relation, above 1,000 related records, %s', (database) => {
  const runner = new QuickJSScriptRunner({ hookTimeoutMs: 20_000 });
  const schema = `job_relation_${process.pid}_${Date.now()}`;
  let engine: ObjectQL;
  let settings: SettingsService;
  let dir: string;
  let worker: string;

  const asAdmin = async (sql: string): Promise<void> => {
    const admin = new SqlDriver({ client: 'pg', connection: PG_URL } as any);
    try { await admin.getKnex().raw(sql, [schema]); } finally { await admin.disconnect(); }
  };
  const useSettings = (env: Record<string, string>): void => {
    settings = new SettingsService({ engine: engine as any, env });
    settings.registerManifest(builtinSettingsManifests.find((m) => m.namespace === 'localization')!);
  };
  const getService = (name: string): unknown => {
    if (name === 'settings') return settings;
    throw new Error(`no service '${name}'`);
  };

  beforeAll(async () => {
    // The package runs from source here, with no built job worker beside it, so the one it ships is bundled.
    worker = mkdtempSync(fileURLToPath(new URL('../../node_modules/.job-relation-test-', import.meta.url)));
    const { jobWorkerConfig } = (await import(new URL('../../tsup.config.ts', import.meta.url).href)) as { jobWorkerConfig: Options };
    await build({ ...jobWorkerConfig, outDir: worker, format: ['esm'], sourcemap: false, config: false, silent: true });
    configureJobWorkerEntry({ url: pathToFileURL(join(worker, 'quickjs-job-worker.js')) });

    dir = mkdtempSync(join(tmpdir(), 'os-45478-'));
    if (database === 'pg') await asAdmin('create schema ??');
    engine = new ObjectQL();
    engine.registerDriver(database === 'pg'
      ? new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [schema] } as any)
      : new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true }), true);
    await engine.init();
    // For the step that gives a context without a zone its organization's.
    await new ObjectQLPlugin(engine).init({
      logger: { info() {}, warn() {}, error() {}, debug() {} }, registerService() {}, hook() {}, trigger() {}, getService,
    } as never);
    for (const object of [...OBJECTS, SysOrganization, SysSetting, SysSettingAudit, SysPlatformSetting, SysPlatformSettingAudit]) {
      engine.registry.registerObject(object as any, 'relation');
    }
    await engine.syncSchemas();
    useSettings({});
    await settings.set('localization', 'timezone', ZONE, { tenantId: ORG });

    const context = { isSystem: true, tenantId: ORG } as any;
    // One more parent on the 9th and one on the 10th: New York's day takes the first only.
    const days = [...Array<string>(PARENTS).fill('2026-01-01'), '2026-03-09', '2026-03-10'];
    const insert = async (object: string, rows: object[]) => {
      for (let i = 0; i < rows.length; i += 200) await engine.insert(object, rows.slice(i, i + 200), { context });
    };
    for (const [parent, lines] of [['rel_order', ['rel_line', 'rel_line_day']], ['rel_order_day', ['rel_line_of_day']]] as const) {
      await insert(parent, days.map((due, i) => ({ id: `${parent}_${i}`, stage: 'open', due, at: `${due}T12:00:00.000Z` })));
      for (const line of lines) await insert(line, days.map((_, i) => ({ id: `${line}_${i}`, parent: `${parent}_${i}` })));
    }
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  }, 120_000);

  afterAll(async () => {
    vi.useRealTimers();
    configureJobWorkerEntry(undefined);
    await engine?.destroy();
    if (database === 'pg') await asAdmin('drop schema ?? cascade');
    rmSync(dir, { recursive: true, force: true });
    rmSync(worker, { recursive: true, force: true });
  });

  /** What a body finds: how many rows, and whether the parents of the 9th and the 10th are among them. */
  const source = (object: string, condition: object): string => `
    const rows = await ctx.api.object('${object}').find({ where: ${JSON.stringify({ parent: condition })}, limit: 5000 });
    const has = (n) => rows.some((row) => row.id === '${object}_' + n);
    const found = [rows.length, has(${PARENTS}), has(${PARENTS + 1})].join(' ');`;
  const options = () => ({ ql: engine, appId: 'relation', getService });
  const fromAction = (object: string, condition: object): Promise<unknown> =>
    actionBodyRunnerFactory(runner, options())({
      name: 'relation_action', type: 'script', body: { language: 'js', source: `${source(object, condition)} return found;`, capabilities: ['api.read'] },
    })!({ params: {}, engine, executionContext: { userId: 'u_1', tenantId: ORG, timezone: ZONE, workspaceLocale: 'en-US' } });
  const fromJob = async (object: string, condition: object): Promise<unknown> => {
    const lines: string[] = [];
    const logger = { info: (line: string) => lines.push(line), warn() {}, error() {}, debug() {} };
    await jobBodyRunnerFactory(runner, { ...options(), logger })({
      name: 'relation_job', organization: ORG,
      body: { language: 'js', source: `${source(object, condition)} ctx.log.info('found=' + found);`, capabilities: ['api.read', 'log'] },
    })!({ jobId: 'run_1' });
    return lines.map((line) => /found=(.*)$/.exec(line)?.[1]).find(Boolean);
  };

  const every = `${PARENTS + 2} true true`;
  const untilThe9th = `${PARENTS + 1} true false`;
  it.each([
    ['the related object names a day', 'rel_line_of_day', { stage: 'open' }, every],
    ['the read\'s own object names a day', 'rel_line_day', { stage: 'open' }, every],
    ['the condition names a date', 'rel_line', { due: { $lte: '2026-03-09' } }, untilThe9th],
    ['the condition asks for today', 'rel_line', { due: { $lte: '{today}' } }, untilThe9th],
    ['the condition bounds a moment by today', 'rel_line', { at: { $lte: '{today}' } }, untilThe9th],
    ['nothing names a day', 'rel_line', { stage: 'open' }, every],
  ])('%s: a job and an action find the same rows', async (_name, object, condition, expected) => {
    expect(await fromAction(object, condition)).toBe(expected);
    expect(await fromJob(object, condition)).toBe(expected);
  }, 60_000);

  it('the other reads of a caller that is the system, with an organization or none, count the same rows', async () => {
    const SYSTEM = { isSystem: true, positions: [], permissions: [] };
    useSettings({ OS_LOCALIZATION_TIMEZONE: ZONE }); // the zone of a caller that names no organization
    for (const context of [{ ...SYSTEM, tenantId: ORG }, SYSTEM]) {
      const where: FilterCondition = { parent: { due: { $lte: '{today}' } } };
      expect(await engine.count('rel_line', { where, context })).toBe(PARENTS + 1);
      expect(await engine.findOne('rel_line', { where, context })).toBeTruthy();
      expect(await engine.aggregate('rel_line', { where, aggregations: [{ function: 'count', alias: 'n' }], context })).toEqual([{ n: PARENTS + 1 }]);
    }
  }, 60_000);
});
