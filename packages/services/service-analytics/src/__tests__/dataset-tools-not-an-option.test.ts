// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45413] `query_dataset` notes the values of its filter that are none of
 * their field's options, such as an option's label: `notAnOption` and
 * `ifNotAnOption`, over the plugin's own translator and a real engine. What
 * counts as such a value is the shared reading's (`filterValuesNotAnOption`,
 * `@objectstack/core`, and its test). Pinned here: the figure is the one the
 * filter as sent gives, which fields are named and to whom, and that a fault
 * costs only the note.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { QueryDatasetOutputSchema } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import { createDatasetTools } from '../dataset-tools.js';
import { answerNotAnOption, type NotAnOptionRequest } from '../dimension-labels.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const DEAL = 'nao_deal';
const ACCOUNT = 'nao_account';
const option = (value: string, label: string) => ({ value, label });
const STAGES = [option('prospecting', 'Prospecting'), option('closed_won', 'Closed Won')];
const FIELDS: Record<string, Record<string, Record<string, unknown>>> = {
  [DEAL]: {
    stage: { name: 'stage', type: 'select', options: STAGES },
    channels: { name: 'channels', type: 'multiselect', options: [option('web', 'Website'), option('phone', 'Phone call')] },
    code: { name: 'code', type: 'select', internal: true, options: [option('c_hidden', 'Hidden code')] },
    grade: { name: 'grade', type: 'select', options: [option('g_secret', 'Secret grade')] },
    title: { name: 'title', type: 'text' },
    account: { name: 'account', type: 'lookup', reference: ACCOUNT },
  },
  [ACCOUNT]: { tier: { name: 'tier', type: 'select', options: [option('key_account', 'Key Account')] } },
};
const DEALS = {
  name: 'nao_deals',
  label: 'Deals',
  object: DEAL,
  include: ['account'],
  dimensions: [
    { name: 'stage', label: 'Stage', field: 'stage', type: 'string' },
    { name: 'tier', label: 'Account tier', field: 'account.tier', type: 'string' },
  ],
  measures: [{ name: 'deal_count', label: 'Deal count', aggregate: 'count' }],
};
const ZH_BUNDLE = { objects: { [DEAL]: { label: '商机', fields: { stage: { label: '阶段', options: { closed_won: '赢单' } } } } } };
const i18n = {
  getLocales: () => ['en', 'zh-CN'],
  getDefaultLocale: () => 'en',
  getTranslations: (locale: string) => (locale === 'zh-CN' ? ZH_BUNDLE : {}),
  t: (key: string) => key,
};
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };
const EN = { userId: 'u_admin', tenantId: 'org_a', locale: 'en' } as ExecutionContext;
const ZH = { ...EN, locale: 'zh-CN' } as ExecutionContext;
/** This caller may read neither `grade` nor the account's `tier`. */
const NARROW = { ...EN, userId: 'u_narrow' } as ExecutionContext;

describe('[#45413] query_dataset — the filter values that are none of their field\'s options', () => {
  let engine: ObjectQL;
  let service: AnalyticsService;

  beforeAll(async () => {
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never) as never, true);
    await engine.init();
    for (const [name, fields] of Object.entries(FIELDS)) {
      engine.registry.registerObject({ name, label: name, fields } as never, '@objectstack/service-analytics');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    await engine.insert(ACCOUNT, { id: 'a1', tier: 'key_account' } as never);
    await engine.insert(DEAL, { id: 'd1', stage: 'closed_won', account: 'a1', grade: 'g_secret' } as never);
    await engine.insert(DEAL, { id: 'd2', stage: 'prospecting' } as never);
    await engine.insert(DEAL, { id: 'd3', stage: 'prospecting' } as never);
    // A row written before its option was retired.
    const driver = (engine as unknown as { getDriver(name?: string): { execute(sql: string): Promise<unknown> } }).getDriver(DEAL);
    await driver.execute(`UPDATE ${DEAL} SET stage = 'on_hold' WHERE id = 'd3'`);

    const names = (object: string, context?: { userId?: string }) => ['id', ...Object.keys(FIELDS[object] ?? {})]
      .filter((name) => context?.userId !== NARROW.userId || !['grade', 'tier'].includes(name));
    const security = {
      getReadFilter: async () => undefined,
      canReadObject: () => true,
      getReadableFields: async (object: string, context?: { userId?: string }) => names(object, context),
      getQueryableFields: async (object: string, context?: { userId?: string }) => names(object, context),
    };
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => ({ data: engine, security, i18n } as Record<string, unknown>)[name] ?? registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    service = registered.analytics as AnalyticsService;
  });
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const ask = async (runtimeFilter: Record<string, unknown> | undefined, ctx: ExecutionContext = EN, analytics: AnalyticsService = service) => {
    const out = await createDatasetTools({ analytics, loadDatasets: async () => [DEALS] }).queryDataset(
      { datasetName: 'nao_deals', selection: { measures: ['deal_count'], ...(runtimeFilter ? { runtimeFilter } : {}) } },
      ctx,
    );
    // The published contract keeps both members.
    const parsed = QueryDatasetOutputSchema.parse(out);
    expect([parsed.notAnOption, parsed.ifNotAnOption]).toEqual([out.notAnOption, out.ifNotAnOption]);
    return { count: out.rows[0]?.deal_count, note: out.notAnOption, sentence: out.ifNotAnOption, out };
  };
  const wonFor = (value: string) => [{ field: 'stage', values: [{ value, storedValue: 'closed_won' }] }];

  it('a label is named with its stored value, and the figure is the one the filter as sent gives', async () => {
    const equal = await ask({ stage: 'Closed Won' });
    expect([equal.count, equal.note]).toEqual([0, wonFor('Closed Won')]);
    expect(equal.sentence).toMatch(/^The values in notAnOption are not options of their field\./);
    // `$ne` a label keeps every row: a figure that is too high, not zero.
    const unequal = await ask({ stage: { $ne: 'Closed Won' } });
    expect([unequal.count, unequal.note]).toEqual([3, wonFor('Closed Won')]);
    // One right value beside one wrong: only the wrong one is named.
    const mixed = await ask({ stage: { $in: ['prospecting', 'Closed Won'] } });
    expect([mixed.count, mixed.note]).toEqual([1, wonFor('Closed Won')]);
  });

  it('matches the labels the caller reads, and writes the sentence in their language', async () => {
    const zh = await ask({ stage: '赢单' }, ZH);
    expect(zh.note).toEqual(wonFor('赢单'));
    expect(zh.sentence).toMatch(/^notAnOption 中的值/);
  });

  it('a value that is no option comes with the options; the rows that still hold a retired one are counted', async () => {
    const retired = await ask({ stage: 'on_hold' });
    expect([retired.count, retired.note]).toEqual([1, [{ field: 'stage', values: [{ value: 'on_hold' }], options: STAGES }]]);
  });

  it('reads a multi-value field, a field no dimension declares, and a path to a related record', async () => {
    expect((await ask({ channels: { $contains: 'Website' } })).note).toEqual([{ field: 'channels', values: [{ value: 'Website', storedValue: 'web' }] }]);
    expect((await ask({ grade: 'Secret grade' })).note).toEqual([{ field: 'grade', values: [{ value: 'Secret grade', storedValue: 'g_secret' }] }]);
    expect((await ask({ 'account.tier': 'Key Account' })).note).toEqual([{ field: 'account.tier', values: [{ value: 'Key Account', storedValue: 'key_account' }] }]);
  });

  it('says nothing for a filter that names options as stored, a field without options, or no filter', async () => {
    for (const filter of [{ stage: 'closed_won' }, { stage: { $in: ['prospecting', 'closed_won'] } }, { stage: { $ne: null } }, { title: 'Closed Won' }, undefined]) {
      const { out } = await ask(filter);
      expect(Object.keys(out), JSON.stringify(filter)).not.toContain('notAnOption');
      expect(Object.keys(out), JSON.stringify(filter)).not.toContain('ifNotAnOption');
    }
  });

  it('a field the caller may not read is refused before the note, and no option of it is listed', async () => {
    for (const [filter, ctx] of [
      [{ grade: 'Secret grade' }, NARROW],
      [{ grade: 'nothing' }, NARROW],
      [{ 'account.tier': 'Key Account' }, NARROW],
      // An internal field is refused to every caller.
      [{ code: 'Hidden code' }, EN],
    ] as const) {
      const refusal = await ask(filter, ctx).then((answer) => answer.out, (error: Error) => error);
      expect(refusal, JSON.stringify(filter)).toBeInstanceOf(Error);
      expect((refusal as Error).message).not.toMatch(/otAnOption|g_secret|key_account|c_hidden/);
    }
    // The same caller is told about a field they may read.
    expect((await ask({ stage: 'Closed Won' }, NARROW)).note).toEqual(wonFor('Closed Won'));
  });

  it('a fault in reading the options leaves the slot unset, and the answer stands without the note', async () => {
    const warn = vi.fn();
    const request: NotAnOptionRequest = { filter: { stage: 'Closed Won' }, locale: 'en' };
    answerNotAnOption(request, DEAL, () => DEAL, { getObjectFields: () => { throw new Error('registry down'); } } as never, { warn });
    expect(request.entries).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('registry down'));

    const unanswered = Object.create(service, {
      queryDataset: {
        value: (...[dataset, selection, context, options]: Parameters<AnalyticsService['queryDataset']>) =>
          service.queryDataset(dataset, selection, context, { ...options, notAnOption: undefined }),
      },
    }) as AnalyticsService;
    const { out, count } = await ask({ stage: 'Closed Won' }, EN, unanswered);
    expect(count).toBe(0);
    expect(Object.keys(out)).not.toContain('notAnOption');
  });
});
