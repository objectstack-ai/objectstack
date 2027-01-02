// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47780] `query_dataset` names the values in its rows in the language the
 * rest of the answer is in, where the host asks for it (`rowsInAnswerLocale`):
 * option labels, the no-value label, the column headers, a standard unit's
 * name and the order a label sort gives. The context's own language is left as
 * it is, and a host that does not ask keeps rows in that language.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import { createDatasetTools, type DatasetToolsDeps } from '../dataset-tools.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const DEAL = 'rl_deal';
const FIELDS = {
  stage: {
    name: 'stage',
    type: 'select',
    options: [{ value: 'open', label: 'B open' }, { value: 'won', label: 'A won' }],
  },
  uom: { name: 'uom', type: 'text', unitConfig: { unitMode: 'code' } },
};
const DEALS = {
  name: 'rl_deals',
  label: 'Deals',
  object: DEAL,
  dimensions: [
    { name: 'stage', label: { en: 'Stage', 'zh-CN': '阶段' }, field: 'stage', type: 'string', nullLabel: { en: 'No stage', 'zh-CN': '未分阶段' } },
    { name: 'uom', label: 'Unit', field: 'uom', type: 'string' },
  ],
  measures: [{ name: 'deal_count', label: { en: 'Deal count', 'zh-CN': '商机数' }, aggregate: 'count' }],
};
const ZH_BUNDLE = { objects: { [DEAL]: { label: '商机', fields: { stage: { label: '阶段', options: { open: '一 进行中', won: '二 赢单' } } } } } };
const i18n = {
  getLocales: () => ['en', 'zh-CN'],
  getDefaultLocale: () => 'en',
  getTranslations: (locale: string) => (locale === 'zh-CN' ? ZH_BUNDLE : {}),
  t: (key: string, locale: string) => (key === 'messages.standardUnitKGM' && locale === 'zh-CN' ? '千克' : key),
};
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };
const EN = { userId: 'u_admin', tenantId: 'org_a', locale: 'en' } as ExecutionContext;
const ZH = { ...EN, locale: 'zh-CN' } as ExecutionContext;

describe('[#47780] query_dataset — the rows speak the answer\'s language where the host asks', () => {
  let engine: ObjectQL;
  let analytics: AnalyticsService;

  beforeAll(async () => {
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never) as never, true);
    await engine.init();
    engine.registry.registerObject({ name: DEAL, label: 'Deal', fields: FIELDS } as never, '@objectstack/service-analytics');
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    await engine.insert(DEAL, { id: 'd1', stage: 'open', uom: 'KGM' } as never);
    await engine.insert(DEAL, { id: 'd2', stage: 'won', uom: 'KGM' } as never);
    await engine.insert(DEAL, { id: 'd3', uom: 'KGM' } as never);
    const all = async () => ['id', ...Object.keys(FIELDS)];
    const security = { getReadFilter: async () => undefined, canReadObject: () => true, getReadableFields: all, getQueryableFields: all };
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => ({ data: engine, security, i18n } as Record<string, unknown>)[name] ?? registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    analytics = registered.analytics as AnalyticsService;
  });
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const ask = async (ctx: ExecutionContext, deps: Partial<DatasetToolsDeps>, selection: Record<string, unknown> = {}) => {
    const out = await createDatasetTools({ analytics, loadDatasets: async () => [DEALS], ...deps }).queryDataset(
      { datasetName: 'rl_deals', selection: { measures: ['deal_count'], dimensions: ['stage'], order: { stage: 'asc' }, ...selection } },
      ctx,
    );
    return {
      stages: out.rows.map((row) => row.stage).filter((stage) => stage != null),
      headers: (out.fields ?? []).map((field) => (field as { label?: string }).label),
      nullLabel: (out.fields ?? []).map((field) => (field as { nullLabel?: string }).nullLabel).find((label) => label !== undefined),
      out,
    };
  };
  const inZh = { translationLocale: async () => 'zh-CN' };
  const ENGLISH = { stages: ['A won', 'B open'], headers: ['Stage', 'Deal count'], nullLabel: 'No stage' };
  const CHINESE = { stages: ['一 进行中', '二 赢单'], headers: ['阶段', '商机数'], nullLabel: '未分阶段' };

  it('an English context and a Chinese answer: options, their order, headers and the no-value label are Chinese', async () => {
    const asked = await ask(EN, { ...inZh, rowsInAnswerLocale: true });
    expect(asked).toMatchObject(CHINESE);
    // The same rows a context in that language gives: one reading, two ways to name it.
    expect((await ask(ZH, {})).out.rows).toEqual(asked.out.rows);
  });

  it('a Chinese context and an English answer: English', async () => {
    expect(await ask(ZH, { translationLocale: async () => 'en', rowsInAnswerLocale: true })).toMatchObject(ENGLISH);
  });

  it('the control: a host that does not ask, or names no language, keeps the context\'s', async () => {
    expect(await ask(EN, inZh)).toMatchObject(ENGLISH);
    expect(await ask(EN, { rowsInAnswerLocale: true })).toMatchObject(ENGLISH);
    expect(await ask(ZH, { rowsInAnswerLocale: true })).toMatchObject(CHINESE);
  });

  it('a standard unit is named in it too', async () => {
    const units = async (ctx: ExecutionContext, deps: Partial<DatasetToolsDeps>) =>
      (await ask(ctx, deps, { dimensions: ['uom'], order: undefined })).out.rows.map((row) => row.uom);
    const zh = await units(ZH, {});
    expect(zh, 'precondition: the unit has a name of its own in each language').not.toEqual(await units(EN, {}));
    expect(await units(EN, { ...inZh, rowsInAnswerLocale: true })).toEqual(zh);
  });

  it('a filter value given by the label the rows show is read back as its stored value', async () => {
    const { out } = await ask(EN, { ...inZh, rowsInAnswerLocale: true }, { runtimeFilter: { stage: '二 赢单' } });
    expect(out.notAnOption).toEqual([{ field: 'stage', values: [{ value: '二 赢单', storedValue: 'won' }] }]);
  });
});
