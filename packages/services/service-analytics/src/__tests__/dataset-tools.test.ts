// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D2–D4] The dataset AI tools — `list_datasets` and `query_dataset`
 * — against a service booted by `AnalyticsServicePlugin` (the plugin-wired
 * admission hooks, bridged to a `security` double) over an engine double that
 * records every read.
 *
 * What is pinned:
 * - D4 caveat: a service WITHOUT the plugin-wired hooks is refused by both
 *   tools before anything is read; the plugin-wired one is served.
 * - The catalogue asks the query's own gates: an object the caller may not
 *   read or that is not API-exposed leaves its dataset ABSENT; a member over a
 *   field the caller may not read is withheld and the narrowing is stated; a
 *   member over an `internal` field is left out for EVERY caller, unstated.
 * - D3 `matches`: equality after normalization, label locales and synonyms,
 *   never a substring, never a withheld member.
 * - `query_dataset`: one NOT_FOUND for missing and hidden; `provenance`
 *   composed from what ran, which the model's input cannot set; the row cap
 *   and `truncated`; `totalGroups`, counted by the statement that grouped the
 *   answer or as the length of a whole grid windowed in memory, and absent
 *   where neither holds; the delegation statement; no `sql`.
 * - [#34919] `nextStep` and `sourceLine` (ADR-0149 M1 note): the decision for
 *   each term, the precedence among mixed cases, the partial-answer rule, the
 *   sentence's language, and that neither sentence names a member the caller
 *   was not admitted to — on a mirror of `examples/app-crm`'s dataset.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ListDatasetsOutputSchema, QueryDatasetOutputSchema, getDatasetToolJsonSchemas } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin } from '../plugin.js';
import { AnalyticsService } from '../analytics-service.js';
import { createDatasetTools, getDatasetToolDefinitions, type DatasetToolsDeps } from '../dataset-tools.js';
import { DATASET_NEXT_STEP_PRECEDENCE, composeDatasetSourceLine, datasetToolSentenceLocale } from '../dataset-next-step.js';
import { answerFilterOptionLabels, type FilterOptionLabelRequest } from '../dimension-labels.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { NativeSQLStrategy } from '../strategies/native-sql-strategy.js';
import type { AnalyticsStrategy } from '../strategies/types.js';

const ME = { userId: 'u_me', tenantId: 'org_a', locale: 'zh-CN' } as ExecutionContext;
const ADMIN = { userId: 'u_admin', tenantId: 'org_a' } as ExecutionContext;

const OBJECTS: Record<string, { enable?: unknown; fields: Record<string, Record<string, unknown>> }> = {
  crm_opp: {
    fields: {
      id: { type: 'text' },
      stage: { type: 'text' },
      region: { type: 'text' },
      amount: { type: 'number' },
      margin: { type: 'number' },
      secret: { type: 'number', internal: true },
    },
  },
  crm_locked: { fields: { id: { type: 'text' }, amount: { type: 'number' } } },
  crm_closed: { enable: { apiEnabled: false }, fields: { id: { type: 'text' }, amount: { type: 'number' } } },
  // [#34919] app-crm's two pipeline objects, as `examples/app-crm/src/objects` declares the fields its datasets read.
  crm_opportunity: {
    fields: {
      id: { type: 'text' },
      stage: { type: 'select' },
      account: { type: 'text' },
      close_date: { type: 'date' },
      amount: { type: 'currency' },
    },
  },
  crm_opportunity_line_item: {
    fields: { id: { type: 'text' }, product: { type: 'text' }, quantity: { type: 'number' }, amount: { type: 'currency' } },
  },
  // [#35005] one 销售额 measure beside an industry and a quarter grouping.
  sales_order: {
    fields: { id: { type: 'text' }, industry: { type: 'text' }, quarter: { type: 'text' }, amount: { type: 'number' }, churn: { type: 'number' } },
  },
};

const PIPELINE = {
  name: 'pipeline',
  label: { en: 'Pipeline', 'zh-CN': '销售分析' },
  description: 'Won and open opportunities.',
  object: 'crm_opp',
  dimensions: [
    { name: 'stage', label: 'Stage', field: 'stage', type: 'string', synonyms: ['阶段', 'phase'], description: 'Sales stage.' },
    { name: 'region', label: 'Region', field: 'region', type: 'string' },
  ],
  measures: [
    {
      name: 'revenue',
      label: { en: 'Revenue', 'zh-CN': '营收' },
      aggregate: 'sum',
      field: 'amount',
      synonyms: ['收入', 'sales'],
      description: { en: 'Won amount.', 'zh-CN': '已赢单金额合计' },
      format: '$0,0',
    },
    { name: 'margin_total', label: 'Margin', aggregate: 'sum', field: 'margin', synonyms: ['毛利'] },
    { name: 'deal_count', label: 'Deals', aggregate: 'count' },
    { name: 'secret_sum', label: 'Secret', aggregate: 'sum', field: 'secret' },
    { name: 'margin_rate', label: 'Margin rate', derived: { op: 'ratio', of: ['margin_total', 'revenue'] } },
  ],
};
const LOCKED = {
  name: 'locked_ds',
  label: 'Locked',
  object: 'crm_locked',
  dimensions: [],
  measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' }],
};
const CLOSED = {
  name: 'closed_ds',
  label: 'Closed',
  object: 'crm_closed',
  dimensions: [],
  measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' }],
};
const SAVED = [PIPELINE, LOCKED, CLOSED];

/** The SQL posture: one strategy, every read through the engine double's `execute`. */
const nativeSql = () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false });

function fakeEngine(rows: Record<string, unknown>[]) {
  const reads: string[] = [];
  const statements: string[] = [];
  return {
    reads,
    statements,
    engine: {
      execute: async (sql: unknown, options?: { object?: string }) => {
        reads.push(`execute:${options?.object ?? String(sql)}`);
        statements.push(String((sql as { sql?: string })?.sql ?? sql));
        return { rows: rows.map((r) => ({ ...r })) };
      },
      hasObjectMiddleware: () => false,
      getObject: (name: string) => OBJECTS[name],
      resolveEffectiveDatasource: () => undefined,
    },
  };
}

/**
 * The security double: u_me may not read `crm_locked` nor the `margin` field;
 * [#34919] u_rep may not read the `amount` field of app-crm's two objects;
 * u_admin reads everything.
 */
function fieldsFor(object: string, ctx?: ExecutionContext): string[] {
  const all = Object.keys(OBJECTS[object]?.fields ?? {});
  if (ctx?.userId === 'u_me') return all.filter((f) => f !== 'margin');
  if (ctx?.userId === 'u_rep' && object.startsWith('crm_opportunity')) return all.filter((f) => f !== 'amount');
  return all;
}
const security = {
  getReadFilter: async () => undefined,
  canReadObject: (object: string, ctx?: ExecutionContext) => !(ctx?.userId === 'u_me' && object === 'crm_locked'),
  getReadableFields: async (object: string, ctx?: ExecutionContext) => fieldsFor(object, ctx),
  getQueryableFields: async (object: string, ctx?: ExecutionContext) => fieldsFor(object, ctx),
};

async function bootWired(rows: Record<string, unknown>[] = [{ stage: 'won', revenue: 100 }]) {
  const { engine, reads, statements } = fakeEngine(rows);
  const registered: Record<string, unknown> = {};
  const warn = vi.fn();
  const ctx = {
    getService: (name: string) => {
      if (name === 'security') return security;
      if (name === 'data') return engine;
      return registered[name];
    },
    registerService: (name: string, svc: unknown) => { registered[name] = svc; },
    replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
    logger: { info() {}, warn, error() {}, debug() {} },
  };
  await new AnalyticsServicePlugin({ queryCapabilities: nativeSql }).init(ctx as never);
  return { service: registered.analytics as AnalyticsService, reads, statements, warn };
}

const loadSaved = vi.fn(async () => SAVED.map((d) => ({ ...d, _diagnostics: { source: 'test' } })));

const messageOf = (e: unknown) => (e as Error).message;

describe('the two AIToolDefinitions', () => {
  it('declares list_datasets then query_dataset, with the spec projections as parameters and outputSchema', () => {
    const defs = getDatasetToolDefinitions();
    expect(defs.map((d) => d.name)).toEqual(['list_datasets', 'query_dataset']);
    const schemas = getDatasetToolJsonSchemas();
    for (const d of defs) {
      expect(d.parameters).toBe(schemas[d.name as 'list_datasets'].parameters);
      expect(d.outputSchema).toBe(schemas[d.name as 'list_datasets'].outputSchema);
      expect(d.label).toEqual(expect.any(String));
    }
    // The D3 rule rides with the tool to an MCP client.
    expect(defs[0].description).toMatch(/ask the user/i);
    expect(defs[0].description).toContain('非指标口径');
    expect(defs[1].description).toContain('provenance');
  });

  it('[#35005] scopes the ask-back to a word with a measure among its candidates', () => {
    const [list] = getDatasetToolDefinitions();
    expect(list.description).toContain('A word with a measure among its candidates: ask the same way');
    expect(list.description).toContain(
      'A word whose candidates are all dimensions is at most a possible grouping: never ask about it, and it never '
      + 'stops a matched measure.',
    );
  });

  it('[#34919] says follow nextStep and cite sourceLine, and names the precedence the executor applies', () => {
    const [list, query] = getDatasetToolDefinitions();
    expect(list.description).toContain('nextStep');
    expect(list.description).toContain(DATASET_NEXT_STEP_PRECEDENCE.join(', '));
    expect(query.description).toContain('sourceLine');
    expect(DATASET_NEXT_STEP_PRECEDENCE).toEqual(['several_measures', 'one_measure', 'candidates_only', 'no_measure']);
  });
});

describe('[ADR-0149 D4 caveat] the tools require the plugin-wired service', () => {
  it('REFUSES both tools on a hand-built service without the admission hooks, before anything is read', async () => {
    const executeRawSql = vi.fn(async () => [{ revenue: 1 }]);
    const handBuilt = new AnalyticsService({
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      queryCapabilities: nativeSql,
      executeRawSql,
      isRegisteredObject: () => true,
    });
    expect(handBuilt.hasPluginWiredAdmission()).toBe(false);
    const load = vi.fn(async () => SAVED);
    const tools = handBuilt.datasetTools({ loadDatasets: load });
    const unwired = { code: 'SERVICE_UNAVAILABLE', status: 503 };
    await expect(tools.listDatasets({}, ME)).rejects.toMatchObject(unwired);
    await expect(
      tools.queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'] } }, ME),
    ).rejects.toMatchObject(unwired);
    expect(load).not.toHaveBeenCalled();
    expect(executeRawSql).not.toHaveBeenCalled();
    // The same service answers the direct call — what the tools refuse to lend their caller.
    await expect(handBuilt.queryDataset(PIPELINE as never, { measures: ['revenue'] } as never, ME)).resolves.toBeDefined();
  });

  it('REFUSES when the analytics service is absent or another implementation', async () => {
    for (const analytics of [undefined, { queryDataset: async () => ({ rows: [] }) }]) {
      const tools = createDatasetTools({ analytics, loadDatasets: loadSaved });
      await expect(tools.listDatasets({}, ME)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    }
  });

  it('SERVES the same calls on the service AnalyticsServicePlugin registered', async () => {
    const { service, reads } = await bootWired();
    expect(service.hasPluginWiredAdmission()).toBe(true);
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    expect(tools.definitions).toBe(getDatasetToolDefinitions());
    const listed = await tools.listDatasets({}, ME);
    expect(listed.datasets.map((d) => d.name)).toEqual(['pipeline']);
    const answered = await tools.queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'] } }, ME);
    expect(answered.rows.length).toBeGreaterThan(0);
    expect(reads).toEqual(['execute:crm_opp']);
  });
});

describe('list_datasets — the catalogue asks the query\'s own gates', () => {
  it('lists only what the caller may query, withholds the unreadable member and states it, omits the internal one unstated', async () => {
    const { service, reads, warn } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const out = await tools.listDatasets({}, ME);

    // locked_ds (object read denied) and closed_ds (not API-exposed) are absent, not marked.
    expect(out.datasets.map((d) => d.name)).toEqual(['pipeline']);
    expect(out.partial).toBeUndefined();
    const [pipeline] = out.datasets;
    expect(pipeline).toMatchObject({
      name: 'pipeline',
      label: '销售分析',
      description: 'Won and open opportunities.',
      object: 'crm_opp',
      membersWithheld: true,
    });
    expect(pipeline.dimensions).toEqual([
      { name: 'stage', label: 'Stage', description: 'Sales stage.', type: 'string', synonyms: ['阶段', 'phase'] },
      { name: 'region', label: 'Region', type: 'string' },
    ]);
    // margin_total and the derived margin_rate read `margin` (withheld);
    // secret_sum reads an internal field (omitted for everyone).
    expect(pipeline.measures.map((m) => m.name)).toEqual(['revenue', 'deal_count']);
    expect(pipeline.measures[0]).toEqual({
      name: 'revenue',
      label: '营收',
      description: '已赢单金额合计',
      aggregate: 'sum',
      format: '$0,0',
      synonyms: ['收入', 'sales'],
    });
    expect(pipeline.matches).toBeUndefined();
    // Nothing was queried to build it.
    expect(reads).toEqual([]);
    // The internal member is reported to the server log, once, by name.
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('dataset AI catalogue'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"pipeline.measures.secret_sum"');
    await tools.listDatasets({}, ME);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('dataset AI catalogue'))).toHaveLength(1);
  });

  it('a dataset only its translation refuses is reported with the language, one refused as written for every caller', async () => {
    const { service, warn } = await bootWired();
    // The translated label equals another member's synonym: the dataset as written parses, this reading does not.
    const translated = {
      ...PIPELINE,
      dimensions: PIPELINE.dimensions.map((d) => (d.name === 'region' ? { ...d, label: 'Sales' } : d)),
    };
    const broken = { ...PIPELINE, name: 'broken', object: 7 };
    const asWritten = vi.fn(async () => [PIPELINE, broken]);
    const tools = (locale: string | undefined, loadDatasetsAsWritten?: () => Promise<readonly unknown[]>) => service.datasetTools({
      loadDatasets: async () => [translated, broken],
      translationLocale: async () => locale,
      ...(loadDatasetsAsWritten ? { loadDatasetsAsWritten } : {}),
    });
    const lines = (name: string) => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes(`"${name}"`));

    expect((await tools('es-ES', asWritten).listDatasets({}, ADMIN)).datasets).toEqual([]);
    expect(lines('pipeline')).toHaveLength(1);
    expect(lines('pipeline')[0]).toContain('for callers in es-ES');
    expect(lines('pipeline')[0]).not.toContain('every caller');
    expect(lines('broken')).toHaveLength(1);
    expect(lines('broken')[0]).toContain('for every caller');
    // Two refused rows, one read of the rows as written.
    expect(asWritten).toHaveBeenCalledTimes(1);

    // The same defects in another language are the same lines.
    await tools('pt-BR', asWritten).listDatasets({}, ADMIN);
    expect(warn.mock.calls.filter((c) => /"(pipeline|broken)"/.test(String(c[0])))).toHaveLength(2);

    // A caller's own language names nothing where the host translated no row, or cannot say.
    for (const [locale, read] of [[undefined, asWritten], ['es-ES', undefined], ['es-ES', async () => { throw new Error('store down'); }]] as const) {
      const fresh = await bootWired();
      const inSpanish = { ...ADMIN, locale: 'es-ES' } as ExecutionContext;
      await fresh.service.datasetTools({
        loadDatasets: async () => [translated],
        translationLocale: async () => locale,
        ...(read ? { loadDatasetsAsWritten: read } : {}),
      }).listDatasets({}, inSpanish);
      const [line] = fresh.warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"pipeline"'));
      expect(line).toContain('for every caller');
    }
  });

  it('a dataset every row of which parses is never read a second time', async () => {
    const { service } = await bootWired();
    const loadDatasetsAsWritten = vi.fn(async () => [PIPELINE]);
    await service.datasetTools({ loadDatasets: async () => [PIPELINE], translationLocale: async () => 'es-ES', loadDatasetsAsWritten })
      .listDatasets({}, ADMIN);
    expect(loadDatasetsAsWritten).not.toHaveBeenCalled();
  });

  it('says which measures are a balance, and at which end of the period', async () => {
    const { service } = await bootWired();
    const stock = {
      ...PIPELINE,
      dimensions: [{ name: 'created', label: 'Created', field: 'created_at', type: 'date' }],
      measures: [
        { name: 'opening', label: 'Opening', aggregate: 'sum', field: 'amount', balance: { at: 'start' } },
        { name: 'moved', label: 'Moved', aggregate: 'sum', field: 'amount' },
        { name: 'closing', label: 'Closing', aggregate: 'sum', field: 'amount', balance: { at: 'end' } },
      ],
    };
    const out = await service.datasetTools({ loadDatasets: async () => [stock] as any }).listDatasets({}, ADMIN);
    expect(out.datasets[0].measures.map((m) => [m.name, m.balance])).toEqual([
      ['opening', 'start'], ['moved', undefined], ['closing', 'end'],
    ]);
  });

  it('says which sums are answered with the opposite sign', async () => {
    const { service } = await bootWired();
    const sales = {
      ...PIPELINE,
      measures: [
        { name: 'moved', label: 'Moved', aggregate: 'sum', field: 'amount', reverseSign: false },
        { name: 'sold', label: 'Sold', aggregate: 'sum', field: 'amount', reverseSign: true },
      ],
    };
    const out = await service.datasetTools({ loadDatasets: async () => [sales] as any }).listDatasets({}, ADMIN);
    expect(out.datasets[0].measures.map((m) => [m.name, 'reverseSign' in m, m.reverseSign])).toEqual([['moved', false, undefined], ['sold', true, true]]);
  });

  it('lists the readable members for a caller who reads them, with no withholding stated; the internal one stays out', async () => {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadSaved }).listDatasets({}, ADMIN);
    expect(out.datasets.map((d) => d.name)).toEqual(['pipeline', 'locked_ds']);
    const pipeline = out.datasets[0];
    expect(pipeline.membersWithheld).toBeUndefined();
    expect(pipeline.measures.map((m) => m.name)).toEqual(['revenue', 'margin_total', 'deal_count', 'margin_rate']);
    // No locale on the context: the inline map resolves to its default.
    expect(pipeline.label).toBe('Pipeline');
    const rate = pipeline.measures.find((m) => m.name === 'margin_rate');
    expect(rate).toEqual({ name: 'margin_rate', label: 'Margin rate' });
  });

  it('reports which terms equal which member — name, any label locale, synonym — and never a substring or a withheld member', async () => {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadSaved }).listDatasets(
      { terms: ['营收', 'Phase', 'deal_count', 'rev', '毛利', 'Revenue'] },
      ME,
    );
    expect(out.datasets[0].matches).toEqual([
      { term: '营收', member: 'measures.revenue', matchedOn: 'label' },
      { term: 'Phase', member: 'dimensions.stage', matchedOn: 'synonym' },
      { term: 'deal_count', member: 'measures.deal_count', matchedOn: 'name' },
      // Case-grouped, `Revenue` is the member's NAME too: one member answers once, name first.
      { term: 'Revenue', member: 'measures.revenue', matchedOn: 'name' },
    ]);
  });

  it('refuses an unknown input key with the prescription, and answers a degraded read as partial', async () => {
    const { service } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    await expect(tools.listDatasets({ terms: ['x'], datasets: ['pipeline'] }, ME)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: 400,
    });

    // [#35707] The caller is told the catalogue could not be read, in a fixed
    // sentence; the loader's own error text goes to the server log alone.
    const warn = vi.fn();
    const failing = service.datasetTools({ loadDatasets: async () => { throw new Error('metadata loader down'); }, logger: { warn } });
    const failed = await failing.listDatasets({}, ME);
    expect(failed).toMatchObject({ datasets: [], partial: true, warning: 'The dataset catalogue could not be read, so no dataset is listed.' });
    expect(JSON.stringify(failed)).not.toContain('metadata loader down');
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining('metadata loader down')]);

    const degraded = service.datasetTools({
      loadDatasets: async () => ({ items: [PIPELINE], partial: true as const, warning: 'one source unavailable' }),
    });
    const short = await degraded.listDatasets({}, ME);
    expect(short.datasets.map((d) => d.name)).toEqual(['pipeline']);
    expect(short).toMatchObject({ partial: true, warning: 'one source unavailable' });
  });
});

describe('query_dataset', () => {
  it('answers one NOT_FOUND for a missing dataset and for one the caller may not query, reading nothing', async () => {
    const { service, reads } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const missing = await tools
      .queryDataset({ datasetName: 'nope', selection: { measures: ['total'] } }, ME)
      .catch((e) => e);
    const hidden = await tools
      .queryDataset({ datasetName: 'locked_ds', selection: { measures: ['total'] } }, ME)
      .catch((e) => e);
    const closed = await tools
      .queryDataset({ datasetName: 'closed_ds', selection: { measures: ['total'] } }, ME)
      .catch((e) => e);
    for (const [e, name] of [[missing, 'nope'], [hidden, 'locked_ds'], [closed, 'closed_ds']] as const) {
      expect(e).toMatchObject({ code: 'NOT_FOUND', status: 404 });
      expect(messageOf(e)).toBe(`Dataset "${name}" not found.`);
    }
    expect(reads).toEqual([]);
  });

  it('runs through queryDataset with the caller\'s context and composes provenance from what ran', async () => {
    const { service } = await bootWired([{ stage: 'won', revenue: 100 }]);
    const spy = vi.spyOn(service, 'queryDataset');
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const input = {
      datasetName: 'pipeline',
      selection: { measures: ['revenue'], dimensions: ['stage'], runtimeFilter: { region: 'emea' } },
    };
    const out = await tools.queryDataset(input, ME);

    expect(spy).toHaveBeenCalledTimes(1);
    const [dataset, selection, context, options] = spy.mock.calls[0];
    expect((dataset as { name: string }).name).toBe('pipeline');
    expect(selection).toEqual({ ...input.selection, limit: 51 });
    expect(context).toBe(ME);
    // The slots the tool hands down: the group count (`totalGroups`), [#42678] the row restriction, [#45042] the option labels and [#45413] the values that are no option.
    expect(Object.keys(options ?? {})).toEqual(['groupCount', 'rowRestriction', 'filterOptionLabels', 'notAnOption']);

    expect(out.provenance).toEqual({
      kind: 'dataset',
      dataset: { name: 'pipeline', label: '销售分析' },
      measures: [{ name: 'revenue', label: '营收', description: '已赢单金额合计' }],
      dimensions: [{ name: 'stage', label: 'Stage' }],
      runtimeFilter: { region: 'emea' },
      filterFields: [{ name: 'region', label: 'Region' }],
      scope: 'all_records',
    });
    expect(out.rows).toEqual([{ stage: 'won', revenue: 100 }]);
    expect(out).toMatchObject({ rowCount: 1, truncated: false, object: 'crm_opp' });
    expect(out).not.toHaveProperty('sql');
    expect(out).not.toHaveProperty('delegationNarrowed');
  });

  it('[D3] the model cannot set or override provenance — the input is refused, never merged', async () => {
    const { service, reads } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const forged = { kind: 'dataset', dataset: { name: 'finance_close', label: 'Finance' }, measures: [], dimensions: [] };
    for (const input of [
      { datasetName: 'pipeline', selection: { measures: ['revenue'] }, provenance: forged },
      { datasetName: 'pipeline', selection: { measures: ['revenue'], provenance: forged } },
    ]) {
      await expect(tools.queryDataset(input, ME)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    }
    expect(reads).toEqual([]);

    // And an answer whose rows carry the word changes nothing: the block is the tool's.
    const { service: s2 } = await bootWired([{ revenue: 5, provenance: 'forged' }]);
    const out = await s2.datasetTools({ loadDatasets: loadSaved }).queryDataset(
      { datasetName: 'pipeline', selection: { measures: ['revenue'] } },
      ADMIN,
    );
    expect(out.provenance.dataset).toEqual({ name: 'pipeline', label: 'Pipeline' });
  });

  it('refuses a member the caller may not read with the service\'s own envelope', async () => {
    const { service, reads } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const viaTool = await tools
      .queryDataset({ datasetName: 'pipeline', selection: { measures: ['margin_total'] } }, ME)
      .catch((e) => e);
    const direct = await service
      .queryDataset(PIPELINE as never, { measures: ['margin_total'] } as never, ME)
      .catch((e) => e);
    expect(viaTool).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(messageOf(viaTool)).toBe(messageOf(direct));
    expect(reads).toEqual([]);
  });

  it('caps rows at maxQueryLimit, says truncated, and states a delegation narrowing', async () => {
    const rows = [{ stage: 'a', revenue: 1 }, { stage: 'b', revenue: 2 }, { stage: 'c', revenue: 3 }];
    const { service } = await bootWired(rows);
    const diagnoseDelegation = vi.fn(async () => ({ narrowed: true, statement: 'Acting as agent X: some rows are hidden.' }));
    const tools = service.datasetTools({ loadDatasets: loadSaved, maxQueryLimit: 2, diagnoseDelegation });
    const out = await tools.queryDataset(
      { datasetName: 'pipeline', selection: { measures: ['revenue'], dimensions: ['stage'] } },
      ME,
    );
    expect(out.rows).toEqual(rows.slice(0, 2));
    expect(out).toMatchObject({ rowCount: 2, truncated: true, delegationNarrowed: true, warning: 'Acting as agent X: some rows are hidden.' });
    expect(diagnoseDelegation).toHaveBeenCalledWith('crm_opp', ME);

    // A probe that throws is "cannot say": no statement, and the answer stands.
    const quiet = service.datasetTools({
      loadDatasets: loadSaved,
      diagnoseDelegation: async () => { throw new Error('probe down'); },
    });
    const plain = await quiet.queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'] } }, ME);
    expect(plain).not.toHaveProperty('delegationNarrowed');
    expect(plain).not.toHaveProperty('warning');
  });

  // The tool asks the service for one row past the cap so `truncated` is a
  // fact, then serves `cap` rows. Every member of the answer aligned to `rows`
  // by index is served to the same length, entry i beside row i: a drill
  // sidecar that kept the probe row described a bucket the caller was never
  // shown. Members aligned to something else are served as the service
  // answered them.
  describe('a truncated answer serves every row-aligned sidecar to the served rows', () => {
    const rows = [
      { stage: 'draft', revenue: 1 },
      { stage: 'paid', revenue: 2 },
      { stage: 'void', revenue: 3 },
    ];

    for (const limit of [1, 2]) {
      it(`limit ${limit}: drillRawRows holds exactly the served rows' raw values, in row order`, async () => {
        const { service } = await bootWired(rows);
        const out = await service.datasetTools({ loadDatasets: loadSaved }).queryDataset(
          { datasetName: 'pipeline', selection: { measures: ['revenue'], dimensions: ['stage'], limit } },
          ADMIN,
        );
        expect(out).toMatchObject({ rowCount: limit, truncated: true, dimensionFields: { stage: 'stage' } });
        expect(out.rows).toHaveLength(limit);
        expect(out.drillRawRows).toHaveLength(out.rows.length);
        out.rows.forEach((row, i) => expect(out.drillRawRows?.[i]).toEqual({ stage: row.stage }));
      });
    }

    it('trims drillRanges with the rows and leaves totals, drillRawTotals, dimensionFields and drillScopes as answered', async () => {
      const { service } = await bootWired();
      const range = (gte: string, lt: string) => ({ closed_on: { field: 'closed_on', gte, lt } });
      const totals = [{ dimensions: [], rows: [{ revenue: 6 }] }];
      const drillRawTotals = [[{}]];
      const drillScopes = { revenue: { amount: { $null: false } } };
      vi.spyOn(service, 'queryDataset').mockResolvedValue({
        rows: rows.map((r) => ({ ...r })),
        fields: [{ name: 'stage', type: 'string' }, { name: 'revenue', type: 'number' }],
        object: 'crm_opp',
        totals,
        dimensionFields: { stage: 'stage' },
        drillRawRows: rows.map((r) => ({ stage: r.stage })),
        drillRawTotals,
        drillRanges: [range('2026-01-01', '2026-02-01'), range('2026-02-01', '2026-03-01'), range('2026-03-01', '2026-04-01')],
        drillScopes,
      });
      const out = await service.datasetTools({ loadDatasets: loadSaved }).queryDataset(
        { datasetName: 'pipeline', selection: { measures: ['revenue'], dimensions: ['stage'], limit: 2 } },
        ADMIN,
      );
      expect(out).toMatchObject({ rowCount: 2, truncated: true });
      expect(out.drillRawRows).toEqual([{ stage: 'draft' }, { stage: 'paid' }]);
      expect(out.drillRanges).toEqual([range('2026-01-01', '2026-02-01'), range('2026-02-01', '2026-03-01')]);
      // Aligned to `totals`, keyed by name, or describing the whole answer: not row-indexed.
      expect(out.totals).toEqual(totals);
      expect(out.drillRawTotals).toEqual(drillRawTotals);
      expect(out.dimensionFields).toEqual({ stage: 'stage' });
      expect(out.drillScopes).toEqual(drillScopes);
    });

    it('CONTROL: an answer within the cap is served as the service answered it', async () => {
      const { service } = await bootWired(rows);
      const direct = await service.queryDataset(PIPELINE as never, { measures: ['revenue'], dimensions: ['stage'] } as never, ADMIN);
      const out = await service.datasetTools({ loadDatasets: loadSaved }).queryDataset(
        { datasetName: 'pipeline', selection: { measures: ['revenue'], dimensions: ['stage'], limit: 3 } },
        ADMIN,
      );
      expect(out).toMatchObject({ rowCount: 3, truncated: false });
      expect(out.rows).toEqual(direct.rows);
      expect(out.drillRawRows).toEqual(direct.drillRawRows);
      expect(out.drillRawRows).toEqual([{ stage: 'draft' }, { stage: 'paid' }, { stage: 'void' }]);
    });
  });

  it('answers 503 when the dataset read itself fails, never NOT_FOUND', async () => {
    const { service } = await bootWired();
    // [#35707] A fixed sentence (the REST door's own); the read's error rides
    // as `cause` and reaches the logger, never the answer.
    const warn = vi.fn();
    const failure = new Error('loader down');
    const tools = service.datasetTools({ loadDatasets: async () => { throw failure; }, logger: { warn } });
    const refused = await tools.queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'] } }, ME)
      .then(() => undefined, (e: unknown) => e as Error & { cause?: unknown });
    expect(refused).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      message: 'The dataset "pipeline" could not be resolved: the dataset read failed. This is a server-side fault, not a missing dataset.',
    });
    expect(refused!.message).not.toContain('loader down');
    expect(refused!.cause).toBe(failure);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining('loader down')]);
  });

  // A selection naming no measure has nothing to project. The spec selection
  // accepts `measures: []`, so it used to reach `service.queryDataset`, whose
  // SELECT had an empty projection: the SQL driver answered 500
  // `DATABASE_ERROR` with its own text, and with dimensions the tool served
  // group rows carrying no measure. The tool now refuses it before anything is
  // read, with the REST door's answer to the same selection
  // (`POST /analytics/dataset/query`: 400 `VALIDATION_FAILED`, the same
  // sentence). Both faces this executor serves are pinned: the direct member
  // the MCP bridge calls, and `execute`, the registry face the product AI's
  // chat tool calls. The dogfood suite holds the REST door and the MCP tool to
  // one answer for one caller.
  it.each([
    ['without dimensions', { measures: [] }],
    ['with dimensions', { measures: [], dimensions: ['stage'] }],
  ])('refuses measures: [] %s 400 VALIDATION_FAILED in the REST door\'s words, on both faces, reading nothing', async (_case, selection) => {
    const { service, reads } = await bootWired();
    const spy = vi.spyOn(service, 'queryDataset');
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const input = { datasetName: 'pipeline', selection };
    const direct = await tools.queryDataset(input, ME).catch((e) => e);
    const chat = await tools.execute({ toolName: 'query_dataset', input }, ME).catch((e) => e);
    for (const e of [direct, chat]) {
      expect(e).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
      expect(messageOf(e)).toBe('body.selection.measures must be a non-empty array of measure names.');
    }
    expect(spy).not.toHaveBeenCalled();
    expect(reads).toEqual([]);
  });

  it('CONTROL: a selection naming a measure, with dimensions, is served on both faces as before', async () => {
    const { service } = await bootWired([{ stage: 'won', revenue: 100 }]);
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const input = { datasetName: 'pipeline', selection: { measures: ['revenue'], dimensions: ['stage'] } };
    const direct = await tools.queryDataset(input, ME);
    const chat = await tools.execute({ toolName: 'query_dataset', input }, ME);
    for (const out of [direct, chat] as Array<{ rows: unknown[]; rowCount: number }>) {
      expect(out.rows).toEqual([{ stage: 'won', revenue: 100 }]);
      expect(out.rowCount).toBe(1);
    }
  });

  it('dispatches by tool name through execute, and refuses an unknown one', async () => {
    const { service } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const listed = await tools.execute({ toolName: 'list_datasets', input: {} }, ME);
    expect((listed as { datasets: unknown[] }).datasets).toHaveLength(1);
    await expect(tools.execute({ toolName: 'drop_dataset', input: {} }, ME)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });
});

// [query_dataset totalGroups] Beside `truncated`: how many groups the selection
// formed before `offset` and `limit` cut them, the same name and meaning as
// `aggregate_records`' `totalGroups` (`dataset-group-count.ts`). Two sources,
// never a read made to count: a window in the ONE statement that grouped and
// cut the answer in the database, or the length of a grid the executor or the
// ObjectQL face windowed in memory, counted only when every read that built it
// is vouched whole. Over a real engine: the SQLite cell always runs, the
// PostgreSQL cell where `OS_TEST_POSTGRES_URL` is set (a named skip otherwise;
// node-postgres answers the count as text). Every read of the object is
// counted, so "no second read" is measured, not assumed. Where neither source
// holds the member is ABSENT — never a number made up from a cut grid.
const TG_OBJECT = 'os_tg_deal';
const TG_ROWS = [
  { id: 'd1', stage: 'lead', region: 'emea', phase: 'p1', amount: 10, closed_on: '2026-01-05' },
  { id: 'd2', stage: 'lead', region: 'apac', phase: 'p1', amount: 20, closed_on: '2026-01-20' },
  { id: 'd3', stage: 'qualified', region: 'emea', phase: 'p2', amount: 30, closed_on: '2026-02-03' },
  { id: 'd4', stage: 'proposal', region: 'emea', phase: 'p2', amount: 40, closed_on: '2026-02-14' },
  { id: 'd5', stage: 'proposal', region: 'amer', phase: 'p3', amount: 50, closed_on: '2026-03-01' },
  { id: 'd6', stage: 'won', region: 'apac', phase: 'p3', amount: 60, closed_on: '2026-03-09' },
  { id: 'd7', stage: 'lost', region: 'amer', phase: 'p3', amount: 70, closed_on: '2026-03-30' },
] as const;
const TG_STAGES = new Set(TG_ROWS.map((r) => r.stage)).size; // 5
const TG_PAIRS = new Set(TG_ROWS.map((r) => `${r.stage}|${r.region}`)).size; // 7
const TG_MONTHS = new Set(TG_ROWS.map((r) => r.closed_on.slice(0, 7))).size; // 3
// A select field with options: the plugin's label resolver makes its dimension
// label-bearing, so the tool's default order (every dimension, ascending, which
// `limit: cap + 1` brings in) sorts it by the label in memory and the window is
// applied there, not in SQL. The labels sort in another order than the values.
const TG_PHASE_OPTIONS = [
  { value: 'p1', label: 'Discovery' },
  { value: 'p2', label: 'Negotiation' },
  { value: 'p3', label: 'Closing' },
];
const TG_PHASES = new Set(TG_ROWS.map((r) => r.phase)).size; // 3
const TG_DATASET = {
  name: 'tg_pipeline',
  label: 'Deal pipeline',
  object: TG_OBJECT,
  dimensions: [
    { name: 'stage', label: 'Stage', field: 'stage', type: 'string' },
    { name: 'region', label: 'Region', field: 'region', type: 'string' },
    { name: 'phase', label: 'Phase', field: 'phase', type: 'string' },
    { name: 'closed', label: 'Closed', field: 'closed_on', type: 'date' },
  ],
  measures: [
    { name: 'revenue', label: 'Revenue', aggregate: 'sum', field: 'amount' },
    { name: 'deals', label: 'Deals', aggregate: 'count' },
    { name: 'emea_revenue', label: 'EMEA revenue', aggregate: 'sum', field: 'amount', filter: { region: 'emea' } },
    { name: 'avg_deal', label: 'Average deal', derived: { op: 'ratio', of: ['revenue', 'deals'] } },
  ],
};
const TG_CELLS = [
  { id: 'sqlite', config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  {
    id: 'postgres',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null),
  },
] as const;
const TG_CALLER = { userId: 'u_tg' } as ExecutionContext;
const tgSecurity = {
  getReadFilter: async () => undefined,
  canReadObject: () => true,
  getReadableFields: async () => ['id', 'stage', 'region', 'phase', 'amount', 'closed_on'],
  getQueryableFields: async () => ['id', 'stage', 'region', 'phase', 'amount', 'closed_on'],
};
const tgQuiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return tgQuiet; } };
const TG_WINDOW = 'COUNT(*) OVER ()';

for (const cell of TG_CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[query_dataset totalGroups] the groups before the cut, counted by the statement that grouped them (${cell.id})${config ? '' : ' (skipped: set OS_TEST_POSTGRES_URL to run this cell)'}`,
    () => {
      let driver: SqlDriver;
      let engine: ObjectQL;
      const reads = { statements: [] as string[], aggregate: 0 };
      const services: Partial<Record<'native' | 'objectql' | 'guarded', AnalyticsService>> = {};
      const loadTg = async () => [{ ...TG_DATASET }];

      const run = async (
        face: 'native' | 'objectql' | 'guarded',
        selection: Record<string, unknown>,
        opts: { maxQueryLimit?: number } = {},
      ) => {
        const before = { statements: reads.statements.length, aggregate: reads.aggregate };
        const out = await services[face]!.datasetTools({ loadDatasets: loadTg, ...opts }).queryDataset(
          { datasetName: TG_DATASET.name, selection },
          TG_CALLER,
        );
        return {
          out,
          statements: reads.statements.slice(before.statements),
          aggregate: reads.aggregate - before.aggregate,
        };
      };

      beforeAll(async () => {
        driver = new SqlDriver(config as never);
        if (cell.id === 'postgres') await (driver as any).execute(`drop table if exists ${TG_OBJECT}`).catch(() => {});
        engine = new ObjectQL({ logger: tgQuiet } as never);
        engine.registerDriver(driver as never, true);
        await engine.init();
        engine.registry.registerObject({
          name: TG_OBJECT,
          label: 'Deal',
          fields: {
            stage: { name: 'stage', type: 'text' },
            region: { name: 'region', type: 'text' },
            phase: { name: 'phase', type: 'select', options: TG_PHASE_OPTIONS },
            amount: { name: 'amount', type: 'number' },
            closed_on: { name: 'closed_on', type: 'date' },
          },
        } as never, '@objectstack/service-analytics');
        await engine.syncSchemas();
        await installDefaultOrganization(engine as never);
        for (const row of TG_ROWS) await engine.insert(TG_OBJECT, { ...row } as never);

        const realExecute = (engine as any).execute.bind(engine);
        (engine as any).execute = (sql: unknown, opts?: { object?: string }) => {
          if (opts?.object === TG_OBJECT) reads.statements.push(String((sql as { sql?: string })?.sql ?? sql));
          return realExecute(sql, opts);
        };
        const realAggregate = engine.aggregate.bind(engine);
        (engine as any).aggregate = (object: string, ...rest: unknown[]) => {
          if (object === TG_OBJECT) reads.aggregate += 1;
          return (realAggregate as any)(object, ...rest);
        };

        for (const [face, caps] of [
          ['native', undefined],
          ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
          ['guarded', undefined],
        ] as const) {
          const registered: Record<string, unknown> = {};
          await new AnalyticsServicePlugin({ ...(caps ? { queryCapabilities: caps } : {}) } as never).init({
            getService: (name: string) => (name === 'data' ? engine : name === 'security' ? tgSecurity : registered[name]),
            registerService: (name: string, svc: unknown) => { registered[name] = svc; },
            replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
            hook: () => {},
            logger: tgQuiet,
          } as never);
          services[face] = registered.analytics as AnalyticsService;
        }
        // A host strategy ahead of the built-ins with a row guard of its own:
        // it serves each query through the native strategy and keeps the first
        // two rows. No built-in path cuts an unwindowed read; this is the shape
        // a cap anywhere under the executor takes, so the arm is pinned on it.
        const native = new NativeSQLStrategy();
        const rowGuard: AnalyticsStrategy = {
          name: 'HostRowGuard',
          priority: 5,
          canHandle: (query, ctx) => native.canHandle(query, ctx),
          execute: async (query, ctx) => {
            const answer = await native.execute(query, ctx);
            return { ...answer, rows: answer.rows.slice(0, 2) };
          },
          generateSql: (query, ctx) => native.generateSql(query, ctx),
        };
        (services.guarded as unknown as { strategies: AnalyticsStrategy[] }).strategies.unshift(rowGuard);
      });

      afterAll(async () => {
        if (cell.id === 'postgres') await (driver as any)?.execute(`drop table if exists ${TG_OBJECT}`).catch(() => {});
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it('a limit below the group count: truncated, and totalGroups counts every group, in one statement', async () => {
        const { out, statements, aggregate } = await run('native', {
          measures: ['revenue'], dimensions: ['stage'], order: { revenue: 'desc' }, limit: 2,
        });
        expect(out).toMatchObject({ rowCount: 2, truncated: true, totalGroups: TG_STAGES });
        expect(out.rows.map((r) => r.stage), 'proposal 90, lost 70').toEqual(['proposal', 'lost']);
        expect(statements, 'one statement grouped, cut and counted').toHaveLength(1);
        expect(statements[0]).toContain(TG_WINDOW);
        expect(aggregate, 'no engine aggregate').toBe(0);
        for (const row of out.rows) expect(row).not.toHaveProperty('__os_group_count');
        expect(QueryDatasetOutputSchema.safeParse(out).success).toBe(true);
      });

      it('an answer not cut: totalGroups equals rowCount', async () => {
        const { out, statements } = await run('native', { measures: ['revenue'], dimensions: ['stage'], limit: 10 });
        expect(out).toMatchObject({ rowCount: TG_STAGES, truncated: false, totalGroups: TG_STAGES });
        expect(statements).toHaveLength(1);
      });

      it('the tool\'s own row cap is a cut too, and two dimensions count their pairs', async () => {
        const capped = await run('native', { measures: ['revenue'], dimensions: ['stage'] }, { maxQueryLimit: 3 });
        expect(capped.out).toMatchObject({ rowCount: 3, truncated: true, totalGroups: TG_STAGES });
        const pairs = await run('native', { measures: ['deals'], dimensions: ['stage', 'region'], limit: 1 });
        expect(pairs.out).toMatchObject({ rowCount: 1, truncated: true, totalGroups: TG_PAIRS });
      });

      it('an offset: the count is before the offset; an empty page past the groups says nothing', async () => {
        const page = await run('native', { measures: ['revenue'], dimensions: ['stage'], limit: 2, offset: 4 });
        expect(page.out).toMatchObject({ rowCount: 1, truncated: false, totalGroups: TG_STAGES });
        const past = await run('native', { measures: ['revenue'], dimensions: ['stage'], limit: 2, offset: 10 });
        expect(past.out).toMatchObject({ rowCount: 0, truncated: false });
        expect(past.out).not.toHaveProperty('totalGroups');
      });

      it('no dimension: one group', async () => {
        const { out } = await run('native', { measures: ['revenue', 'deals'] });
        expect(out).toMatchObject({ rowCount: 1, truncated: false, totalGroups: 1 });
        expect(out.rows[0]).toEqual({ revenue: 280, deals: 7 });
      });

      it('a label-bearing dimension in the tool\'s default order, not cut: the grid windowed in memory is counted, totalGroups equals rowCount', async () => {
        const { out, statements, aggregate } = await run('native', { measures: ['deals'], dimensions: ['phase'] });
        expect(out).toMatchObject({ rowCount: TG_PHASES, truncated: false, totalGroups: TG_PHASES });
        expect(out.totalGroups).toBe(out.rowCount);
        expect(statements, 'the one grouped read, no second read to count').toHaveLength(1);
        expect(statements[0], 'no window in SQL: the order is by label, so the window ran in memory').not.toContain(TG_WINDOW);
        expect(statements[0]).not.toMatch(/\bLIMIT\b/i);
        expect(aggregate).toBe(0);
        expect(QueryDatasetOutputSchema.safeParse(out).success).toBe(true);
      });

      it('a label-bearing dimension in the tool\'s default order, cut: truncated, and totalGroups counts the whole grid', async () => {
        const capped = await run('native', { measures: ['deals'], dimensions: ['phase'] }, { maxQueryLimit: 2 });
        expect(capped.out).toMatchObject({ rowCount: 2, truncated: true, totalGroups: TG_PHASES });
        expect(capped.statements).toHaveLength(1);
        const deals = capped.out.rows.map((r) => r.deals);
        expect(deals, 'ordered by label: Closing (p3), Discovery (p1)').toEqual([3, 2]);
        // The in-memory window knows the whole grid, so a page past it still counts.
        const past = await run('native', { measures: ['deals'], dimensions: ['phase'], limit: 2, offset: 10 });
        expect(past.out).toMatchObject({ rowCount: 0, truncated: false, totalGroups: TG_PHASES });
      });

      it('an assembled grid (a measure with its own filter, a derived measure) is counted, with nothing extra read to count it', async () => {
        for (const [measures, reads] of [[['revenue', 'emea_revenue'], 2], [['avg_deal'], 1]] as const) {
          const { out, statements } = await run('native', { measures: [...measures], dimensions: ['stage'], limit: 2 });
          expect(out, measures.join(',')).toMatchObject({ rowCount: 2, truncated: true, totalGroups: TG_STAGES });
          expect(statements, `${measures.join(',')}: the pass's own reads only`).toHaveLength(reads);
          for (const sql of statements) expect(sql).not.toContain(TG_WINDOW);
        }
      });

      it('the engine\'s aggregate answers every group and the ObjectQL face windows them in memory: a date bucket, and the face itself', async () => {
        const bucketed = await run('native', {
          measures: ['revenue'], dimensions: ['closed'], timeDimensions: [{ dimension: 'closed', granularity: 'month' }], limit: 1,
        });
        expect(bucketed.out).toMatchObject({ rowCount: 1, truncated: true, totalGroups: TG_MONTHS });
        expect(bucketed.aggregate, 'the ObjectQL face answered, once').toBe(1);
        const face = await run('objectql', { measures: ['revenue'], dimensions: ['stage'], limit: 2 });
        expect(face.out).toMatchObject({ rowCount: 2, truncated: true, totalGroups: TG_STAGES });
        expect(face.aggregate).toBe(1);
        expect(face.statements).toHaveLength(0);
        const labelled = await run('objectql', { measures: ['deals'], dimensions: ['phase'] }, { maxQueryLimit: 1 });
        expect(labelled.out).toMatchObject({ rowCount: 1, truncated: true, totalGroups: TG_PHASES });
        expect(labelled.aggregate).toBe(1);
      });

      it('absent where a cap cut the grid before the in-memory window: a host row guard', async () => {
        const { out, statements } = await run('guarded', { measures: ['deals'], dimensions: ['phase'] });
        expect(out, 'the guard kept two of the three groups').toMatchObject({ rowCount: 2, truncated: false });
        expect(out).not.toHaveProperty('totalGroups');
        expect(statements).toHaveLength(1);
      });
    },
  );
}

describe('[query_dataset totalGroups] a SQL dialect the strategy does not know is not guessed at', () => {
  it('runs no window and leaves totalGroups out', async () => {
    // The engine double names no driver, so the strategy's dialect is `unknown`.
    const rows = [{ stage: 'a', revenue: 1 }, { stage: 'b', revenue: 2 }, { stage: 'c', revenue: 3 }];
    const { service, statements } = await bootWired(rows);
    const out = await service.datasetTools({ loadDatasets: loadSaved }).queryDataset(
      { datasetName: 'pipeline', selection: { measures: ['revenue'], dimensions: ['stage'], limit: 1 } },
      ADMIN,
    );
    expect(out).toMatchObject({ rowCount: 1, truncated: true });
    expect(out).not.toHaveProperty('totalGroups');
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain('LIMIT 2');
    expect(statements[0]).not.toContain(TG_WINDOW);
  });
});

// [query_dataset totalGroups] The count is the served answer's, or absent. The
// primary grid is counted by its own statement; the `totals` reads run after
// it. When one of them meets a missing source, the service serves the empty
// answer, and a count already written would pair `rowCount: 0` with the groups
// of a grid that was never served. Over a real SQLite engine: the second
// statement of the call fails as a table that vanished between the two would.
describe('[query_dataset totalGroups] a totals read that meets a missing source serves no count', () => {
  const OBJECT = 'os_tg_vanish';
  const DATASET = {
    name: 'tg_vanish',
    label: 'Vanishing pipeline',
    object: OBJECT,
    dimensions: [{ name: 'stage', label: 'Stage', field: 'stage', type: 'string' }],
    measures: [{ name: 'revenue', label: 'Revenue', aggregate: 'sum', field: 'amount' }],
  };
  let engine: ObjectQL;
  let service: AnalyticsService;
  const statements: string[] = [];
  let failFrom = Number.POSITIVE_INFINITY;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: tgQuiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: OBJECT,
      label: 'Deal',
      fields: { stage: { name: 'stage', type: 'text' }, amount: { name: 'amount', type: 'number' } },
    } as never, '@objectstack/service-analytics');
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    for (const [i, stage] of ['lead', 'qualified', 'won'].entries()) {
      await engine.insert(OBJECT, { id: `v${i}`, stage, amount: 10 * (i + 1) } as never);
    }
    const realExecute = (engine as any).execute.bind(engine);
    (engine as any).execute = (sql: unknown, opts?: { object?: string }) => {
      if (opts?.object === OBJECT) {
        statements.push(String((sql as { sql?: string })?.sql ?? sql));
        if (statements.length >= failFrom) return Promise.reject(new Error(`SQLITE_ERROR: no such table: ${OBJECT}`));
      }
      return realExecute(sql, opts);
    };
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => (name === 'data' ? engine : name === 'security' ? tgSecurity : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: tgQuiet,
    } as never);
    service = registered.analytics as AnalyticsService;
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const ask = () => service.datasetTools({ loadDatasets: async () => [{ ...DATASET }] }).queryDataset(
    { datasetName: DATASET.name, selection: { measures: ['revenue'], dimensions: ['stage'], totals: { groupings: [[]] } } },
    TG_CALLER,
  );

  it('CONTROL: with the totals read served, the primary statement counts the groups', async () => {
    failFrom = Number.POSITIVE_INFINITY;
    statements.length = 0;
    const out = await ask();
    expect(out).toMatchObject({ rowCount: 3, truncated: false, totalGroups: 3 });
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain(TG_WINDOW);
  });

  it('with the totals read failing as a missing source: the empty answer, and no totalGroups', async () => {
    statements.length = 0;
    failFrom = 2;
    const out = await ask();
    expect(statements, 'the primary statement ran and counted before the totals read failed').toHaveLength(2);
    expect(statements[0]).toContain(TG_WINDOW);
    expect(out).toMatchObject({ rowCount: 0 });
    expect(out).not.toHaveProperty('totalGroups');
  });
});

// [ADR-0149] The dataset is the one declared definition: `query_dataset`
// answers only the members it declares. A raw field (`amount`), the
// service's ad-hoc `count`, a suffix spelling (`amount_sum`) or an
// undeclared dimension used to reach `service.queryDataset`, which minted an
// aggregate for it, and the answer's provenance then cited that aggregate as
// a governed metric. The tool refuses it before anything is read, on both
// faces, naming the members this caller may use, so the model picks one or
// falls back to the object query tools.
describe('query_dataset refuses a member the dataset does not declare', () => {
  it.each([
    ['a raw field as a measure', { measures: ['amount'] }, 'amount', 'measures'],
    ['the ad-hoc count', { measures: ['count'] }, 'count', 'measures'],
    ['a suffix spelling', { measures: ['amount_sum'] }, 'amount_sum', 'measures'],
    ['a dataset-qualified spelling of a declared measure', { measures: ['pipeline.revenue'] }, 'pipeline.revenue', 'measures'],
    ['an undeclared measure beside a declared one', { measures: ['revenue', 'amount'] }, 'amount', 'measures'],
    ['a raw field as a dimension', { measures: ['revenue'], dimensions: ['amount'] }, 'amount', 'dimensions'],
    [
      'a raw field as a time dimension',
      { measures: ['revenue'], timeDimensions: [{ dimension: 'closed_on', granularity: 'month' }] },
      'closed_on',
      'timeDimensions',
    ],
  ])('%s: 400 INVALID_FIELD naming the member and the declared ones, on both faces, reading nothing', async (_case, selection, member, param) => {
    const { service, reads } = await bootWired();
    const spy = vi.spyOn(service, 'queryDataset');
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const input = { datasetName: 'pipeline', selection };
    const direct = await tools.queryDataset(input, ADMIN).catch((e) => e);
    const chat = await tools.execute({ toolName: 'query_dataset', input }, ADMIN).catch((e) => e);
    for (const e of [direct, chat]) {
      expect(e).toBeInstanceOf(Error);
      expect(e).toMatchObject({ code: 'INVALID_FIELD', status: 400, member, param, cube: 'pipeline' });
      // The declared members the caller may use are named, so the model can pick one.
      for (const declared of ['revenue', 'margin_total', 'deal_count', 'margin_rate', 'stage', 'region']) {
        expect(messageOf(e)).toContain(declared);
      }
    }
    expect(spy).not.toHaveBeenCalled();
    expect(reads).toEqual([]);
  });

  it('names only the members THIS caller may use: never a withheld one, never one over an internal field', async () => {
    const { service } = await bootWired();
    const e = await service
      .datasetTools({ loadDatasets: loadSaved })
      .queryDataset({ datasetName: 'pipeline', selection: { measures: ['amount'] } }, ME)
      .catch((err) => err);
    expect(e).toMatchObject({ code: 'INVALID_FIELD', status: 400, member: 'amount' });
    expect(messageOf(e)).toContain('revenue');
    expect(messageOf(e)).not.toContain('margin_total');
    expect(messageOf(e)).not.toContain('secret');
  });

  it('a dataset that is missing or hidden is still NOT_FOUND first, whatever the members', async () => {
    const { service } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    for (const datasetName of ['nope', 'locked_ds']) {
      await expect(
        tools.queryDataset({ datasetName, selection: { measures: ['amount'] } }, ME),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    }
  });

  it('CONTROL: every declared measure (a derived one included) and dimension is served', async () => {
    const { service } = await bootWired([{ stage: 'won', revenue: 100 }]);
    const spy = vi.spyOn(service, 'queryDataset');
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const out = await tools.queryDataset(
      { datasetName: 'pipeline', selection: { measures: ['revenue', 'deal_count', 'margin_rate'], dimensions: ['stage', 'region'] } },
      ADMIN,
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(out.provenance.measures.map((m) => m.name)).toEqual(['revenue', 'deal_count', 'margin_rate']);
  });

  it('CONTROL: a time dimension the dataset declares reaches the service', async () => {
    const { service } = await bootWired();
    const spy = vi.spyOn(service, 'queryDataset');
    await service
      .datasetTools({ loadDatasets: loadSaved })
      .queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'], timeDimensions: [{ dimension: 'stage' }] } }, ADMIN)
      .catch(() => undefined);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

// ── [#32072, ADR-0150 D3] query_dataset resolves the name by package ────────
// The tools' callers (the MCP bridges) belong to no package, and the input
// carries none, so `datasetName` resolves by the one package-scoped rule for a
// caller with no package, over the holders the listed items' `_packageId`s
// name: the environment's own item, else the one package holder; a name two
// packages hold is refused naming both. It never takes the first listed.
// Admission comes first (epic ruling 6766102988 on #32098, ADR-0149 D2): only
// the holders the caller may query are candidates, and a hidden one is never
// named.
describe('[#32072] query_dataset resolves the dataset by package (ADR-0150 D3)', () => {
  const ALPHA = 'com.acme.alpha';
  const BETA = 'com.acme.beta';
  const held = (packageId: string | undefined, label: string) =>
    ({ ...PIPELINE, label, ...(packageId !== undefined ? { _packageId: packageId } : {}), _diagnostics: { source: 'test' } });
  const run = async (listed: unknown[], context: ExecutionContext = ADMIN) => {
    const { service, reads } = await bootWired([{ stage: 'won', revenue: 100 }]);
    const spy = vi.spyOn(service, 'queryDataset');
    const tools = service.datasetTools({ loadDatasets: async () => listed.map((d) => ({ ...(d as object) })) });
    const answer = await tools
      .queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'] } }, context)
      .catch((e: unknown) => e);
    return { answer, spy, reads };
  };
  /** A `pipeline` over `crm_locked`, which u_me may not read: hidden from ME, admitted to ADMIN. */
  const lockedHeld = (packageId: string, label: string) => ({
    name: 'pipeline', label, object: 'crm_locked', dimensions: [],
    measures: [{ name: 'revenue', label: 'Revenue', aggregate: 'sum', field: 'amount' }],
    _packageId: packageId, _diagnostics: { source: 'test' },
  });
  /** Everything an answer carries a reader could see: the thrown error's own fields, or the result. */
  const visible = (answer: unknown) =>
    answer instanceof Error
      ? JSON.stringify({ message: answer.message, ...(answer as unknown as Record<string, unknown>) })
      : JSON.stringify(answer);

  it('a name two packages hold is refused 409 RESOURCE_CONFLICT naming both, whichever is listed first; nothing is read', async () => {
    for (const listed of [[held(ALPHA, 'Alpha'), held(BETA, 'Beta')], [held(BETA, 'Beta'), held(ALPHA, 'Alpha')]]) {
      const { answer, spy, reads } = await run(listed);
      expect(answer).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
      expect(messageOf(answer)).toContain(ALPHA);
      expect(messageOf(answer)).toContain(BETA);
      expect(spy).not.toHaveBeenCalled();
      expect(reads).toEqual([]);
    }
  });

  // Was "…and is refused even when one holder's item fails the parse". Forced by
  // the admission-first ruling (6766102988): an item the parse leaves out is
  // refused for every caller, so it is admitted to none and is no candidate.
  it('an item the parse leaves out is admitted to no caller: the other holder is served, the broken one never named', async () => {
    const broken = { ...held(BETA, 'Beta'), measures: [{ name: 'x', aggregate: 'not_a_real_agg' }] };
    const { answer, spy } = await run([held(ALPHA, 'Alpha'), broken]);
    expect(answer).toMatchObject({ rowCount: 1 });
    expect((spy.mock.calls[0][0] as { label?: unknown }).label).toBe('Alpha');
    expect(visible(answer)).not.toContain(BETA);
  });

  it('admitted to neither holder: NOT_FOUND, byte-equal to the answer for a name nothing holds; neither is named', async () => {
    const missing = await run([], ME);
    const hidden = await run([lockedHeld(ALPHA, 'Alpha'), lockedHeld(BETA, 'Beta')], ME);
    expect(hidden.answer).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(visible(hidden.answer)).toBe(visible(missing.answer));
    expect(messageOf(hidden.answer)).toBe(messageOf(missing.answer));
    expect(visible(hidden.answer)).not.toContain(ALPHA);
    expect(visible(hidden.answer)).not.toContain(BETA);
    expect(hidden.spy).not.toHaveBeenCalled();
    expect(hidden.reads).toEqual([]);
  });

  it('admitted to exactly one holder: that one is served, in either list order, and the hidden holder is never named', async () => {
    for (const listed of [[held(ALPHA, 'Alpha'), lockedHeld(BETA, 'Beta')], [lockedHeld(BETA, 'Beta'), held(ALPHA, 'Alpha')]]) {
      const { answer, spy } = await run(listed, ME);
      expect(answer).toMatchObject({ rowCount: 1 });
      expect(spy).toHaveBeenCalledTimes(1);
      expect((spy.mock.calls[0][0] as { label?: unknown; _packageId?: unknown })).toMatchObject({ label: 'Alpha', _packageId: ALPHA });
      expect(visible(answer)).not.toContain(BETA);
    }
  });

  it('admitted to two of three holders: 409 naming only those two; the hidden third is never named', async () => {
    const GAMMA = 'com.acme.gamma';
    const { answer, spy } = await run([held(ALPHA, 'Alpha'), lockedHeld(BETA, 'Beta'), held(GAMMA, 'Gamma')], ME);
    expect(answer).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(messageOf(answer)).toContain(ALPHA);
    expect(messageOf(answer)).toContain(GAMMA);
    expect(visible(answer)).not.toContain(BETA);
    expect(spy).not.toHaveBeenCalled();
  });

  it('a degraded read (`partial: true`) with fewer than two admitted holders is 503, never a 404 or a pick; nothing is read', async () => {
    for (const items of [[], [held(ALPHA, 'Alpha')]]) {
      const { service, reads } = await bootWired([{ stage: 'won', revenue: 100 }]);
      const spy = vi.spyOn(service, 'queryDataset');
      const tools = service.datasetTools({
        loadDatasets: async () => ({ items, partial: true as const, warning: 'one source did not answer' }),
      });
      const answer = await tools
        .queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'] } }, ADMIN)
        .catch((e: unknown) => e);
      expect(answer).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(messageOf(answer)).toContain('one source did not answer');
      expect(spy).not.toHaveBeenCalled();
      expect(reads).toEqual([]);
    }
  });

  it('two listed rows of ONE holder (an overlay beside the composite) are one holder: served, never a TypeError', async () => {
    const one = await run([held(ALPHA, 'Overlay'), held(ALPHA, 'Composite')]);
    expect(one.answer).toMatchObject({ rowCount: 1 });
    expect((one.spy.mock.calls[0][0] as { label?: unknown }).label).toBe('Overlay');
    // The holder's first row that parsed, as the `find` before answered.
    const broken = { ...held(ALPHA, 'Broken'), measures: [{ name: 'x', aggregate: 'not_a_real_agg' }] };
    const parsedSecond = await run([broken, held(ALPHA, 'Good')]);
    expect(parsedSecond.answer).toMatchObject({ rowCount: 1 });
    expect((parsedSecond.spy.mock.calls[0][0] as { label?: unknown }).label).toBe('Good');
    // Beside a second holder the rule still refuses, naming each holder once.
    const two = await run([held(ALPHA, 'Overlay'), held(ALPHA, 'Composite'), held(BETA, 'Beta')]);
    expect(two.answer).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(two.answer).not.toBeInstanceOf(TypeError);
  });

  it('CONTROL: one package holder is served, the same dataset the list carried', async () => {
    const { answer, spy } = await run([held(ALPHA, 'Alpha'), { ...LOCKED, _packageId: BETA }]);
    expect(answer).toMatchObject({ rowCount: 1 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.calls[0][0] as { label?: unknown; _packageId?: unknown })).toMatchObject({ label: 'Alpha', _packageId: ALPHA });
  });

  it('CONTROL: the environment\'s own item (no `_packageId`, or the `sys_metadata` sentinel) is served', async () => {
    for (const env of [held(undefined, 'Env'), held('sys_metadata', 'Env')]) {
      const { answer, spy } = await run([env]);
      expect(answer).toMatchObject({ rowCount: 1 });
      expect((spy.mock.calls[0][0] as { label?: unknown }).label).toBe('Env');
    }
  });

  it('a holder whose only item fails the parse is still not found, as before', async () => {
    const broken = { ...held(ALPHA, 'Alpha'), measures: [{ name: 'x', aggregate: 'not_a_real_agg' }] };
    const { answer, spy } = await run([broken]);
    expect(answer).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('[#34763] list_datasets candidates — only what this caller may read, never beside a match', () => {
  /** Every candidate names a dataset the same answer lists and a member that entry lists. */
  function expectResolvable(out: Awaited<ReturnType<ReturnType<AnalyticsService['datasetTools']>['listDatasets']>>) {
    for (const c of out.candidates ?? []) {
      const entry = out.datasets.find((d) => d.name === c.dataset);
      expect(entry, `${c.dataset} is listed`).toBeDefined();
      const [kind, name] = c.member.split('.') as ['measures' | 'dimensions', string];
      expect(entry![kind].map((m) => m.name), `${c.member} is listed in ${c.dataset}`).toContain(name);
    }
    expect(ListDatasetsOutputSchema.safeParse(out).success).toBe(true);
  }

  // Near is on whole words (#47687), so each near form holds a member's words whole beside another word.
  const TERMS = ['revenue earned', '营收', 'secret', 'rate', 'margin total sum', 'margin rate change'];

  it('offers the readable near member for a term that matched nothing, and nothing for a term that matched', async () => {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadSaved }).listDatasets({ terms: TERMS }, ME);
    // `secret` (an internal-field member), `rate` and `margin rate change` (members
    // over the unreadable `margin`) and `margin total sum` (near one of them and
    // a measure of locked_ds, which u_me may not query, and of closed_ds, which
    // is not API-exposed) offer nothing.
    expect(out.candidates).toEqual([{ term: 'revenue earned', dataset: 'pipeline', member: 'measures.revenue' }]);
    expect(out.datasets[0].matches).toEqual([{ term: '营收', member: 'measures.revenue', matchedOn: 'label' }]);
    expectResolvable(out);
  });

  it('a caller who reads more is offered more, from the same rule; an unexposed dataset is offered to nobody', async () => {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadSaved }).listDatasets({ terms: TERMS }, ADMIN);
    expect(out.candidates).toEqual([
      { term: 'revenue earned', dataset: 'pipeline', member: 'measures.revenue' },
      { term: 'rate', dataset: 'pipeline', member: 'measures.margin_rate' },
      // It contains "margin total" (`margin_total`, folded) and "total"; datasets in listing order.
      { term: 'margin total sum', dataset: 'pipeline', member: 'measures.margin_total' },
      { term: 'margin total sum', dataset: 'locked_ds', member: 'measures.total' },
      { term: 'margin rate change', dataset: 'pipeline', member: 'measures.margin_total' },
      { term: 'margin rate change', dataset: 'pipeline', member: 'measures.margin_rate' },
    ]);
    expect(out.candidates!.some((c) => c.dataset === 'closed_ds' || c.member === 'measures.secret_sum')).toBe(false);
    expectResolvable(out);
  });

  it('a term with a match anywhere in the answer has no candidate, though a member is near it', async () => {
    const { service } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    // `margin` equals margin_total's label; margin_rate ("Margin rate") contains it and is not offered.
    const matched = await tools.listDatasets({ terms: ['margin'] }, ADMIN);
    expect(matched.datasets[0].matches).toEqual([{ term: 'margin', member: 'measures.margin_total', matchedOn: 'label' }]);
    expect('candidates' in matched).toBe(false);
    // The control: a near form with no match is offered both members.
    const near = await tools.listDatasets({ terms: ['margin rate change'] }, ADMIN);
    expect(near.candidates?.map((c) => c.member)).toEqual(['measures.margin_total', 'measures.margin_rate']);
  });

  it('omits the key when nothing is offered: no terms, every term matched, or nothing readable is near', async () => {
    const { service } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    for (const input of [{}, { terms: ['营收', 'phase'] }, { terms: ['secret', 'rate', 'margin total sum', 'qa_no_word'] }]) {
      const out = await tools.listDatasets(input, ME);
      expect('candidates' in out, JSON.stringify(input)).toBe(false);
    }
  });
});

/**
 * [#34919] `examples/app-crm`'s `crm_opportunity_metrics`
 * (`src/datasets/opportunity.dataset.ts`), member for member with its labels
 * and synonyms, beside a second dataset over app-crm's line items. app-crm
 * declares one dataset, and the D1 rule refuses a word that answers to two
 * members of one dataset, so "a word with two matches" needs a second dataset:
 * `deal value` is `total_amount`'s synonym there and `line_amount`'s here.
 */
const CRM_OPPORTUNITY_METRICS = {
  name: 'crm_opportunity_metrics',
  label: 'Opportunity Metrics',
  description: 'Semantic layer for sales-pipeline counts and amounts',
  object: 'crm_opportunity',
  dimensions: [
    { name: 'stage', label: 'Stage', field: 'stage', type: 'string', synonyms: ['sales stage', 'deal stage', 'pipeline stage', '销售阶段', '商机阶段', '漏斗阶段'] },
    { name: 'account', label: 'Account', field: 'account', type: 'string', synonyms: ['customer', 'client', 'company', '客户', '公司', '客户名称'] },
    { name: 'close_date', label: 'Close Date', field: 'close_date', type: 'date', dateGranularity: 'month', synonyms: ['closing month', 'expected close date', '成交日期', '预计成交日期', '成交月份'] },
  ],
  measures: [
    { name: 'opp_count', label: 'Opportunities', aggregate: 'count', synonyms: ['deal count', 'number of deals', '商机数', '商机数量', '机会数'] },
    { name: 'total_amount', label: 'Total Amount', aggregate: 'sum', field: 'amount', format: '0,0', synonyms: ['deal value', 'opportunity amount', '商机金额', '金额合计'] },
    { name: 'avg_amount', label: 'Avg Deal Size', aggregate: 'avg', field: 'amount', format: '0,0', synonyms: ['average deal value', 'average opportunity amount', '平均商机金额'] },
  ],
};
const CRM_LINE_ITEM_METRICS = {
  name: 'crm_line_item_metrics',
  label: 'Line Item Metrics',
  object: 'crm_opportunity_line_item',
  // `deal count` is also `opp_count`'s synonym in the other dataset: a word equal to a measure there and a dimension here.
  dimensions: [{ name: 'product', label: 'Product', field: 'product', type: 'string', synonyms: ['deal count'] }],
  measures: [
    { name: 'line_amount', label: 'Line Amount', aggregate: 'sum', field: 'amount', synonyms: ['deal value', '明细金额'] },
    { name: 'quantity_total', label: 'Quantity', aggregate: 'sum', field: 'quantity' },
  ],
};
const loadCrm = async () => [CRM_OPPORTUNITY_METRICS, CRM_LINE_ITEM_METRICS];
const REP = { userId: 'u_rep', tenantId: 'org_a' } as ExecutionContext;
/** The members u_rep may not read (each over `amount`), by every word a sentence could name them with. */
const WITHHELD_WORDS = ['Total Amount', 'total_amount', 'Avg Deal Size', 'avg_amount', 'Line Amount', 'line_amount'];
/** Ruling B's ask-first instruction for a left-out word with candidates, by the locale the context names. */
const ASK_FIRST: Record<string, string> = {
  en: 'ask the user which one is meant before using it; do not pick one',
  'zh-CN': '先问用户指的是哪一个再使用；不要替用户选',
  'zh-TW': '先問使用者指的是哪一個再使用；不要替使用者選',
  'ja-JP': '使う前にどれを指しているかユーザーに確認してください。代わりに選ばないでください',
};
const FOUR_LOCALES = [ADMIN, { ...ADMIN, locale: 'zh-CN' }, { ...ADMIN, locale: 'zh-TW' }, { ...ADMIN, locale: 'ja-JP' }] as ExecutionContext[];
/** The question owed outright when every word sent is a grouping (D3 rule 5), by the locale the context names. */
const GROUPING_ALONE: Record<string, string> = {
  en: 'A grouping alone is no answer: ask the user which number they mean.',
  'zh-CN': '只有分组维度还不能回答：问用户想看哪个数字。',
  'zh-TW': '只有分組維度還不能回答：問使用者想看哪個數字。',
  'ja-JP': 'グループ分けだけでは回答になりません：どの数値を知りたいかユーザーに確認してください。',
};
/**
 * The same question as a condition, after the fallback sentence of a note that
 * also names a grouping: the executor cannot tell a word for a thing measured
 * from a filter value, so the client, which read the question, judges it.
 */
const ONLY_IF_NO_NUMBER: Record<string, string> = {
  en: 'Only when the question has no word for a thing measured, ask the user which number they mean instead.',
  'zh-CN': '只有当问题本身没有说要看哪个数字时，才改为问用户想看哪个数字。',
  'zh-TW': '只有當問題本身沒有說要看哪個數字時，才改為問使用者想看哪個數字。',
  'ja-JP': '質問そのものがどの数値も指していない場合に限り、代わりにどの数値を知りたいかユーザーに確認してください。',
};

type ListOut = Awaited<ReturnType<ReturnType<AnalyticsService['datasetTools']>['listDatasets']>>;

/**
 * The invariants `DatasetNextStepSchema` names and cannot refuse: the answer
 * parses; `nextStep` is present exactly when terms were sent; every term it
 * names was sent; a `candidates_only` term has entries in `candidates`; a
 * measure case's terms have measure entries in `matches`.
 */
function expectNextStepInvariants(out: ListOut, sent: readonly string[] | undefined) {
  expect(ListDatasetsOutputSchema.safeParse(out).success).toBe(true);
  if (sent === undefined || sent.length === 0) {
    expect('nextStep' in out).toBe(false);
    return;
  }
  const step = out.nextStep!;
  expect(step).toBeDefined();
  for (const term of step.terms) {
    expect(sent).toContain(term);
    // Distinct members: a word sent twice repeats its entries in `matches`.
    const measureHits = [...new Set(out.datasets.flatMap((d) => (d.matches ?? [])
      .filter((m) => m.term === term && m.member.startsWith('measures.'))
      .map((m) => `${d.name}.${m.member}`)))];
    const offered = (out.candidates ?? []).filter((c) => c.term === term);
    if (step.decision === 'one_measure') expect(measureHits).toHaveLength(1);
    if (step.decision === 'several_measures') expect(measureHits.length).toBeGreaterThan(1);
    if (step.decision === 'candidates_only') expect([measureHits.length, offered.length > 0]).toEqual([0, true]);
    if (step.decision === 'no_measure') expect([measureHits.length, offered.length]).toEqual([0, 0]);
  }
  expect(new Set(step.terms).size).toBe(step.terms.length);
}

describe('[#34919] list_datasets nextStep on examples/app-crm — the decision each word gets', () => {
  async function ask(terms: string[] | undefined, ctx: ExecutionContext = ADMIN) {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadCrm }).listDatasets(terms === undefined ? {} : { terms }, ctx);
    expectNextStepInvariants(out, terms);
    return out;
  }

  it('a word with one match ⇒ one_measure, naming the measure, its dataset and the names to query', async () => {
    const out = await ask(['商机数']);
    expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['商机数'] });
    expect(out.nextStep!.note).toContain('Opportunities (dataset: Opportunity Metrics)');
    expect(out.nextStep!.note).toContain('"crm_opportunity_metrics"');
    expect(out.nextStep!.note).toContain('"opp_count"');
  });

  it('one_measure beside a near-miss word: the measure is computed and the note names the left-out word with its candidates (ruling B)', async () => {
    const CANDIDATES = ['Total Amount', 'Avg Deal Size', 'Line Amount'];
    for (const ctx of [ADMIN, { ...ADMIN, locale: 'zh-CN' }, { ...ADMIN, locale: 'zh-TW' }, { ...ADMIN, locale: 'ja-JP' }] as ExecutionContext[]) {
      const out = await ask(['商机数', '金额'], ctx);
      expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['商机数'] });
      const note = out.nextStep!.note;
      expect(note, String(ctx.locale)).toContain('"opp_count"');
      expect(note, String(ctx.locale)).toContain('金额');
      for (const label of [...CANDIDATES, 'Line Item Metrics']) expect(note, `${ctx.locale} ⇒ ${label}`).toContain(label);
      // Ruling B's ask-first sentence, after the candidates it is about.
      const ask1st = ASK_FIRST[String(ctx.locale ?? 'en')];
      expect(note, `${ctx.locale} ⇒ ask first`).toContain(ask1st);
      expect(note.indexOf(ask1st), String(ctx.locale)).toBeGreaterThan(note.indexOf('Line Item Metrics'));
    }
    expect((await ask(['商机数', '金额'])).nextStep!.note).toContain('Total Amount (dataset: Opportunity Metrics)');
    // The control: alone, the measure word's note asks nothing first.
    expect((await ask(['商机数'])).nextStep!.note).not.toContain(ASK_FIRST.en);
  });

  it('one_measure beside an unknown word and a grouping word: the note keeps the unknown word\'s labelled fallback and names the grouping', async () => {
    for (const ctx of [ADMIN, { ...ADMIN, locale: 'zh-CN' }, { ...ADMIN, locale: 'zh-TW' }, { ...ADMIN, locale: 'ja-JP' }] as ExecutionContext[]) {
      const out = await ask(['商机数', '库存周转', '销售阶段'], ctx);
      expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['商机数'] });
      const note = out.nextStep!.note;
      expect(note, String(ctx.locale)).toContain('库存周转');
      expect(note, String(ctx.locale)).toContain('query_records');
      expect(note, String(ctx.locale)).toContain('Stage');
    }
    expect((await ask(['商机数', '库存周转', '销售阶段'])).nextStep!.note).toContain('Stage (dataset: Opportunity Metrics)');
    // The control: alone, the measure word's note sends nobody to the object tools.
    expect((await ask(['商机数'])).nextStep!.note).not.toContain('query_records');
  });

  it('candidates_only beside an unknown word and a grouping word: the note names both, the unknown one with its labelled fallback (ruling B, seat S3)', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['库存周转', '金额', '销售阶段'], ctx);
      expect(out.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['金额'] });
      const note = out.nextStep!.note;
      for (const label of ['Total Amount', 'Avg Deal Size', 'Line Amount']) expect(note, `${ctx.locale} ⇒ ${label}`).toContain(label);
      expect(note, String(ctx.locale)).toContain('库存周转');
      expect(note, String(ctx.locale)).toContain('query_records');
      expect(note, String(ctx.locale)).toContain('Stage');
    }
    const two = await ask(['库存周转', '金额']);
    expect(two.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['金额'] });
    expect(two.nextStep!.note).toContain('"库存周转" equals no measure and has no possible reading.');
    expect(two.nextStep!.note).toContain('no governed metric was used for them');
    expect((await ask(['金额', '销售阶段'])).nextStep!.note).toContain('Stage (dataset: Opportunity Metrics)');
    // The control: alone, the near-miss word's note carries no unknown-word fallback. It names the object tools only
    // inside the grouping note's conditional sentence, which is the client's to judge.
    const alone = (await ask(['金额'])).nextStep!.note;
    expect(alone).not.toContain('has no possible reading');
    expect(alone).not.toContain('no governed metric was used for them');
    expect(alone.indexOf('query_records')).toBeGreaterThan(alone.indexOf('If it asks for a breakdown or a ranking and that dataset does not carry everything it is to be split or ranked by'));
    expect(alone.indexOf('query_records')).toBe(alone.lastIndexOf('query_records'));
  });

  it('two words that equal the same measure are one metric, not "each its own"', async () => {
    const out = await ask(['商机数', '商机数量']);
    expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['商机数', '商机数量'] });
    expect(out.nextStep!.note).not.toContain('Each is its own metric');
    expect(out.nextStep!.note).toContain('using that measure');
    // The control: two words with two measures are two metrics.
    expect((await ask(['商机数', '商机金额'])).nextStep!.note).toContain('Each is its own metric');
  });

  // [#34996] One object answers "库存周转 by 销售阶段" through the fallback, so the
  // note carries the fallback and never the outright question: a note that said
  // both was read as "ask". The grouping word is still named as the grouping it
  // equals. The executor cannot know that 库存周转 is the word for the thing
  // measured, so the question survives as ONE conditional sentence after the
  // fallback, for the client to judge: only when the question names no number.
  it('a mixed no_measure note falls back for the unknown word; the question is a condition, never outright', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['库存周转', '销售阶段'], ctx);
      const where = String(ctx.locale ?? 'en');
      expect(out.nextStep, where).toMatchObject({ decision: 'no_measure', terms: ['库存周转', '销售阶段'] });
      const note = out.nextStep!.note;
      expect(note, where).toContain('query_records');
      expect(note, where).toContain('Stage');
      expect(note, `${where} ⇒ no outright question`).not.toContain(GROUPING_ALONE[where]);
      expect(note, `${where} ⇒ the condition`).toContain(ONLY_IF_NO_NUMBER[where]);
      expect(note.indexOf('query_records'), `${where} ⇒ fallback first`).toBeLessThan(note.indexOf(ONLY_IF_NO_NUMBER[where]));
      // The control, same locale: alone, the grouping word asks outright which number is meant, and sends nobody to the object tools.
      const alone = (await ask(['销售阶段'], ctx)).nextStep!.note;
      expect(alone, `${where} ⇒ alone asks`).toContain(GROUPING_ALONE[where]);
      expect(alone, where).not.toContain(ONLY_IF_NO_NUMBER[where]);
      expect(alone, where).not.toContain('query_records');
    }
  });

  // [#34996] The same note serves a call with no word for a thing measured: a
  // grouping and a filter value ("break it down by sales stage for the west
  // region"). The words alone do not tell it from the case above, which is why
  // the condition is written in the client's terms and is the last sentence.
  it('a grouping beside a filter value gets the same note: the condition is what makes it right for a question with no number', async () => {
    for (const ctx of FOUR_LOCALES) {
      const where = String(ctx.locale ?? 'en');
      const out = await ask(['sales stage', 'west region'], ctx);
      expect(out.nextStep, where).toMatchObject({ decision: 'no_measure', terms: ['sales stage', 'west region'] });
      expect(out.candidates ?? [], where).toEqual([]);
      const note = out.nextStep!.note;
      expect(note.endsWith(ONLY_IF_NO_NUMBER[where]), `${where} ⇒ the condition closes the note`).toBe(true);
      expect(note, where).not.toContain(GROUPING_ALONE[where]);
      // Controls. An unknown word with no grouping beside it has nothing to ask about: the fallback, no condition.
      const unknown = (await ask(['west region'], ctx)).nextStep!;
      expect(unknown, where).toMatchObject({ decision: 'no_measure', terms: ['west region'] });
      expect(unknown.note, where).toContain('query_records');
      expect(unknown.note, where).not.toContain(ONLY_IF_NO_NUMBER[where]);
      // A matched measure beside both settles which number is meant: neither form of the question.
      const measured = (await ask(['商机数', 'sales stage', 'west region'], ctx)).nextStep!;
      expect(measured, where).toMatchObject({ decision: 'one_measure', terms: ['商机数'] });
      expect(measured.note, where).not.toContain(ONLY_IF_NO_NUMBER[where]);
      expect(measured.note, where).not.toContain(GROUPING_ALONE[where]);
    }
  });

  it('a word with two matches ⇒ several_measures, the note naming each by its label and its dataset\'s label', async () => {
    const out = await ask(['deal value']);
    expect(out.nextStep).toMatchObject({ decision: 'several_measures', terms: ['deal value'] });
    expect(out.nextStep!.note).toContain('Total Amount (dataset: Opportunity Metrics)');
    expect(out.nextStep!.note).toContain('Line Amount (dataset: Line Item Metrics)');
  });

  it('a near-miss word ⇒ candidates_only, the note naming each offered member by its label and its dataset\'s label', async () => {
    const out = await ask(['金额']);
    expect(out.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['金额'] });
    expect(out.candidates!.map((c) => c.member)).toEqual(['measures.total_amount', 'measures.avg_amount', 'measures.line_amount']);
    for (const named of ['Total Amount (dataset: Opportunity Metrics)', 'Avg Deal Size (dataset: Opportunity Metrics)', 'Line Amount (dataset: Line Item Metrics)']) {
      expect(out.nextStep!.note).toContain(named);
    }
  });

  it('an unknown word ⇒ no_measure, and the note sends the reader to the object tools', async () => {
    const out = await ask(['库存周转']);
    expect(out.nextStep).toMatchObject({ decision: 'no_measure', terms: ['库存周转'] });
    expect(out.nextStep!.note).toContain('query_records');
  });

  it('a word equal only to a dimension ⇒ no_measure, naming the grouping, and asks for the number instead of falling back', async () => {
    const out = await ask(['销售阶段']);
    expect(out.nextStep).toMatchObject({ decision: 'no_measure', terms: ['销售阶段'] });
    expect(out.nextStep!.note).toContain('Stage (dataset: Opportunity Metrics)');
    expect(out.nextStep!.note).not.toContain('query_records');
  });

  it('no terms, or an empty list, ⇒ no nextStep', async () => {
    await ask(undefined);
    await ask([]);
  });

  it('a withheld member appears in no decision and no sentence (N5)', async () => {
    // u_rep reads no `amount`: total_amount, avg_amount and line_amount are withheld.
    for (const terms of [['deal value'], ['金额'], ['商机金额', '销售阶段'], ['商机数', 'deal value', '金额']]) {
      const out = await ask(terms, REP);
      const text = JSON.stringify(out.nextStep);
      for (const word of WITHHELD_WORDS) expect(text, `${terms.join('+')} ⇒ ${word}`).not.toContain(word);
    }
    // What the same words read as for u_rep: the withheld equalities are gone, so nothing is a measure.
    expect((await ask(['deal value'], REP)).nextStep).toMatchObject({ decision: 'no_measure', terms: ['deal value'] });
    expect((await ask(['金额'], REP)).nextStep).toMatchObject({ decision: 'no_measure', terms: ['金额'] });
    // The control: the same words name those members for a caller who reads `amount`.
    expect((await ask(['deal value'])).nextStep!.note).toContain('Total Amount');
  });
});

/**
 * [#47686] A word that equals nothing here may name something hidden from the
 * caller, and the note says so in one fixed sentence: the same for a word whose
 * measure is withheld and for one nothing records, in each language, so it is
 * no sign that something is hidden (ruling record 6977609191).
 */
describe('[#47686] list_datasets no_measure — what is missing may be hidden', () => {
  const noteOf = async (term: string, ctx: ExecutionContext) => {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadCrm }).listDatasets({ terms: [term] }, ctx);
    expect(out.nextStep!.decision).toBe('no_measure');
    return out.nextStep!.note.split(term).join('TERM');
  };

  it('a caller the measure is withheld from and one nothing is withheld from read the same bytes', async () => {
    const notes = new Set<string>();
    for (const { locale = 'en' } of FOUR_LOCALES) {
      // `deal value` names a measure u_rep may not see; 库存周转 names nothing for anybody.
      const withheld = await noteOf('deal value', { ...REP, locale } as ExecutionContext);
      expect(withheld).toBe(await noteOf('库存周转', { ...ADMIN, locale } as ExecutionContext));
      expect(withheld).toBe(await noteOf('库存周转', { ...REP, locale } as ExecutionContext));
      notes.add(withheld);
    }
    expect(notes.size).toBe(FOUR_LOCALES.length);
    const [en, hans, hant, ja] = [...notes];
    expect(en).toMatch(/may be hidden from you, never that it is not recorded\.$/);
    expect(hans).toMatch(/可能对你隐藏，不要说它没有记录。$/);
    expect(hant).toMatch(/可能對你隱藏，不要說它沒有記錄。$/);
    expect(ja).toMatch(/非表示の可能性がある.*記録されていないとは言わないでください。$/);
  });

  it('CONTROL: a grouping alone asks which number is meant, and nothing is missing', async () => {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadCrm }).listDatasets({ terms: ['销售阶段'] }, ADMIN);
    expect(out.nextStep!.note).not.toContain('not recorded');
  });
});

describe('[#34919] list_datasets nextStep — the precedence among mixed cases', () => {
  async function decide(terms: string[]) {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: loadCrm }).listDatasets({ terms }, ADMIN);
    expectNextStepInvariants(out, terms);
    return { decision: out.nextStep!.decision, terms: out.nextStep!.terms };
  }

  it('N1: a dimension-matched word never outranks a measure-matched one', async () => {
    expect(await decide(['商机金额', '销售阶段'])).toEqual({ decision: 'one_measure', terms: ['商机金额'] });
    expect(await decide(['销售阶段', '商机金额'])).toEqual({ decision: 'one_measure', terms: ['商机金额'] });
  });

  it('several_measures > one_measure > candidates_only > no_measure, naming every word in the reported case', async () => {
    expect(await decide(['商机数', 'deal value'])).toEqual({ decision: 'several_measures', terms: ['deal value'] });
    expect(await decide(['金额', 'deal value'])).toEqual({ decision: 'several_measures', terms: ['deal value'] });
    expect(await decide(['deal value', '库存周转'])).toEqual({ decision: 'several_measures', terms: ['deal value'] });
    expect(await decide(['金额', '商机数'])).toEqual({ decision: 'one_measure', terms: ['商机数'] });
    expect(await decide(['库存周转', '金额'])).toEqual({ decision: 'candidates_only', terms: ['金额'] });
    expect(await decide(['库存周转', '销售阶段'])).toEqual({ decision: 'no_measure', terms: ['库存周转', '销售阶段'] });
    // Two words with one measure each are two metrics: both named, in the order sent.
    expect(await decide(['商机金额', '商机数', '销售阶段'])).toEqual({ decision: 'one_measure', terms: ['商机金额', '商机数'] });
  });

  it('a word equal to one measure and to a dimension is one_measure: the dimension is not counted', async () => {
    expect(await decide(['deal count'])).toEqual({ decision: 'one_measure', terms: ['deal count'] });
  });

  it('a word sent twice is one word, and the member it equals is counted once', async () => {
    expect(await decide(['商机数', '商机数'])).toEqual({ decision: 'one_measure', terms: ['商机数'] });
  });
});

/**
 * [#35005] An ask-back is owed only for the word being measured. A word whose
 * candidates are all dimensions (「按行业」 near 行业, "this quarter" near
 * `quarter`) is offered as a possible grouping: no question about it, and no
 * stop for a matched measure. A word with a measure among its candidates keeps
 * the question. The decision and the answer's `candidates` are unchanged: only
 * the sentence is scoped.
 */
describe('[#35005] list_datasets nextStep — a grouping or time word with a candidate does not stop a matched measure', () => {
  const SALES_METRICS = {
    name: 'sales_metrics',
    label: 'Sales Metrics',
    object: 'sales_order',
    dimensions: [
      { name: 'industry', label: { en: 'Industry', 'zh-CN': '行业' }, field: 'industry', type: 'string' },
      { name: 'quarter', label: { en: 'Quarter', 'zh-CN': '季度' }, field: 'quarter', type: 'string' },
    ],
    measures: [
      { name: 'sales_amount', label: { en: 'Revenue', 'zh-CN': '销售额' }, aggregate: 'sum', field: 'amount' },
      { name: 'churn_rate', label: { en: 'Churn Rate', 'zh-CN': '流失率' }, aggregate: 'avg', field: 'churn' },
    ],
  };
  /** The sentence that offers a grouping and asks nothing about it, by the locale the context names. */
  const GROUPING_OFFER: Record<string, string> = {
    en: 'A possible grouping is not a question: do not ask the user about it',
    'zh-CN': '可能的分组维度不需要追问：不要就它问用户',
    'zh-TW': '可能的分組維度不需要追問：不要就它問使用者',
    'ja-JP': 'グループ分けの候補は確認の対象ではありません',
  };
  /** The reported candidates_only question: compute nothing until the user answers. */
  const ASK_BEFORE_COMPUTING: Record<string, string> = {
    en: 'compute nothing until they answer',
    'zh-CN': '用户回答前不要计算',
    'zh-TW': '使用者回答前不要計算',
    'ja-JP': '回答があるまで計算しないでください',
  };
  const loc = (ctx: ExecutionContext) => String(ctx.locale ?? 'en');

  async function ask(terms: string[], ctx: ExecutionContext = ADMIN) {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: async () => [SALES_METRICS] }).listDatasets({ terms }, ctx);
    expectNextStepInvariants(out, terms);
    return out;
  }

  it('「按行业」 + 销售额 ⇒ one_measure, computed with no question back, 行业 offered as a possible grouping', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['按行业', '销售额'], ctx);
      expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['销售额'] });
      // The answer's candidates are what they were: the word is still offered its dimension.
      expect(out.candidates).toEqual([{ term: '按行业', dataset: 'sales_metrics', member: 'dimensions.industry' }]);
      const note = out.nextStep!.note;
      expect(note, loc(ctx)).toContain('"sales_amount"');
      expect(note, loc(ctx)).toContain('按行业');
      expect(note, `${loc(ctx)} ⇒ no ask-first`).not.toContain(ASK_FIRST[loc(ctx)]);
      expect(note, `${loc(ctx)} ⇒ no ask-before-computing`).not.toContain(ASK_BEFORE_COMPUTING[loc(ctx)]);
      expect(note, `${loc(ctx)} ⇒ grouping offered`).toContain(GROUPING_OFFER[loc(ctx)]);
    }
    const en = (await ask(['按行业', '销售额'])).nextStep!.note;
    expect(en).toContain('"按行业" matches no member exactly; it may name a grouping: Industry (dataset: Sales Metrics).');
    expect(en).not.toContain('possible readings');
  });

  it('"this quarter" + "revenue" ⇒ one_measure, computed with no question back, quarter offered as a possible grouping', async () => {
    const out = await ask(['this quarter', 'revenue']);
    expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['revenue'] });
    expect(out.candidates).toEqual([{ term: 'this quarter', dataset: 'sales_metrics', member: 'dimensions.quarter' }]);
    const note = out.nextStep!.note;
    expect(note).toContain('"this quarter" matches no member exactly; it may name a grouping: Quarter (dataset: Sales Metrics).');
    expect(note).toContain(GROUPING_OFFER.en);
    expect(note).not.toContain(ASK_FIRST.en);
    // 本季度 contains 季度 the same way.
    const zh = await ask(['本季度', '销售额'], { ...ADMIN, locale: 'zh-CN' } as ExecutionContext);
    expect(zh.nextStep).toMatchObject({ decision: 'one_measure', terms: ['销售额'] });
    expect(zh.nextStep!.note).toContain(GROUPING_OFFER['zh-CN']);
    expect(zh.nextStep!.note).not.toContain(ASK_FIRST['zh-CN']);
  });

  it('a bare near-miss measure word still asks: candidates_only, compute nothing until the user answers', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['销售'], ctx);
      expect(out.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['销售'] });
      expect(out.candidates).toEqual([{ term: '销售', dataset: 'sales_metrics', member: 'measures.sales_amount' }]);
      expect(out.nextStep!.note, loc(ctx)).toContain(ASK_BEFORE_COMPUTING[loc(ctx)]);
      expect(out.nextStep!.note, loc(ctx)).not.toContain(GROUPING_OFFER[loc(ctx)]);
    }
  });

  it('[#34996] before either question the note sends a word that is not the user\'s own again, and the question is for the user\'s own word', async () => {
    /** The re-send sentence, by the locale the context names. */
    const OWN_PHRASE_FIRST: Record<string, string> = {
      en: 'a word you cut out of a longer phrase the user wrote, or reworded, is not asked about; call list_datasets once more with that phrase exactly as written, never the whole question.',
      'zh-CN': '如果某个词是你从用户写的更长词组里截出来的，或是你改写过的，就不要就它提问，改用用户原话里的完整词组（不是整句问题）再调用一次 list_datasets。',
      'zh-TW': '如果某個詞是你從使用者寫的更長詞組裡截出來的，或是你改寫過的，就不要就它提問，改用使用者原話裡的完整詞組（不是整句問題）再呼叫一次 list_datasets。',
      'ja-JP': 'ユーザーが書いたより長い語句から切り出した語や、言い換えた語については確認せず、ユーザーが書いたとおりの語句（質問文全体ではなく）でもう一度だけ list_datasets を呼び出してください。',
    };
    /** What conditions each question: the word is the user's own. */
    const USERS_OWN: Record<string, readonly [alone: string, beside: string]> = {
      en: ['For a word that is the user\'s own, ask the user which one they mean', 'that is the user\'s own, ask the user which one is meant'],
      'zh-CN': ['如果这个词就是用户的原话，先问用户指的是哪一个', '如果就是用户的原话，先问用户指的是哪一个再使用'],
      'zh-TW': ['如果這個詞就是使用者的原話，先問使用者指的是哪一個', '如果就是使用者的原話，先問使用者指的是哪一個再使用'],
      'ja-JP': ['ユーザー自身が書いた語については、どれを指しているかユーザーに確認し', 'ユーザー自身の書いた語であれば、使う前にどれを指しているかユーザーに確認してください'],
    };
    for (const ctx of FOUR_LOCALES) {
      // Reported candidates_only, and left out beside a matched measure: the same sentence, before the question.
      const alone = await ask(['销售'], ctx);
      const beside = await ask(['revenue', 'churn'], ctx);
      const cases = [[alone.nextStep!.note, USERS_OWN[loc(ctx)][0]], [beside.nextStep!.note, USERS_OWN[loc(ctx)][1]]] as const;
      for (const [note, question] of cases) {
        const resend = note.indexOf(OWN_PHRASE_FIRST[loc(ctx)]);
        expect(resend, `${loc(ctx)} ⇒ re-send sentence`).toBeGreaterThan(-1);
        expect(note.indexOf(question), `${loc(ctx)} ⇒ the conditioned question follows it`).toBeGreaterThan(resend);
      }
      // The answer is what it was: the word is still a candidate, never a match, and the case does not move.
      expect(alone.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['销售'] });
      expect(alone.datasets.flatMap((d) => d.matches ?? [])).toEqual([]);
      expect(beside.nextStep).toMatchObject({ decision: 'one_measure', terms: ['revenue'] });
      // No question owed, no re-send sentence: a grouping candidate, a match, an unknown word.
      for (const terms of [['按行业', '销售额'], ['revenue'], ['库存周转']]) {
        expect((await ask(terms, ctx)).nextStep!.note, `${loc(ctx)} ${terms.join('+')}`).not.toContain(OWN_PHRASE_FIRST[loc(ctx)]);
      }
    }
  });

  it('a matched measure beside a word with a measure candidate still asks about that word (营收 + churn)', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['revenue', 'churn'], ctx);
      expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['revenue'] });
      expect(out.nextStep!.note, `${loc(ctx)} ⇒ ask first`).toContain(ASK_FIRST[loc(ctx)]);
      expect(out.nextStep!.note, loc(ctx)).not.toContain(GROUPING_OFFER[loc(ctx)]);
    }
  });

  it('a word with a measure AND a dimension among its candidates keeps the question', async () => {
    const out = await ask(['industry revenue', '销售额']);
    expect(out.candidates!.map((c) => c.member)).toEqual(['measures.sales_amount', 'dimensions.industry']);
    expect(out.nextStep).toMatchObject({ decision: 'one_measure', terms: ['销售额'] });
    expect(out.nextStep!.note).toContain(ASK_FIRST.en);
    expect(out.nextStep!.note).not.toContain(GROUPING_OFFER.en);
    const alone = await ask(['industry revenue']);
    expect(alone.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['industry revenue'] });
    expect(alone.nextStep!.note).toContain(ASK_BEFORE_COMPUTING.en);
  });

  it('both kinds at once: the measure word is asked about and the grouping word is offered', async () => {
    const withMeasure = (await ask(['churn', '按行业', '销售额'])).nextStep!;
    expect(withMeasure).toMatchObject({ decision: 'one_measure', terms: ['销售额'] });
    expect(withMeasure.note).toContain(ASK_FIRST.en);
    expect(withMeasure.note).toContain(GROUPING_OFFER.en);
    // The ask-first sentence is about churn's readings and comes before the grouping offer.
    expect(withMeasure.note.indexOf(ASK_FIRST.en)).toBeLessThan(withMeasure.note.indexOf('"按行业"'));
    const noMeasure = (await ask(['销售', '按行业'])).nextStep!;
    expect(noMeasure).toMatchObject({ decision: 'candidates_only', terms: ['销售', '按行业'] });
    expect(noMeasure.note).toContain(ASK_BEFORE_COMPUTING.en);
    expect(noMeasure.note).toContain(GROUPING_OFFER.en);
  });

  it('a lone grouping word with a candidate keeps candidates_only and asks which number, never about the grouping', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['this quarter'], ctx);
      // The decision is the spec's: a term with entries in `candidates` is candidates_only.
      expect(out.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['this quarter'] });
      const note = out.nextStep!.note;
      expect(note, loc(ctx)).toContain(GROUPING_OFFER[loc(ctx)]);
      expect(note, loc(ctx)).not.toContain(ASK_BEFORE_COMPUTING[loc(ctx)]);
    }
    expect((await ask(['this quarter'])).nextStep!.note).toContain('ask the user which number they mean');
  });

  // [#34996] "How many sales orders this quarter?" with no order-count measure:
  // "sales orders" is unknown and "this quarter" is near a dimension. The object
  // tools answer the count, so the note offers the grouping, sends the unknown
  // word to its labelled fallback and never asks outright; the question is left
  // as the closing condition, for a question that names no number.
  it('a grouping candidate beside an unknown word: the unknown word falls back and the question is only the closing condition', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['sales orders', 'this quarter'], ctx);
      expect(out.nextStep, loc(ctx)).toMatchObject({ decision: 'candidates_only', terms: ['this quarter'] });
      expect(out.candidates).toEqual([{ term: 'this quarter', dataset: 'sales_metrics', member: 'dimensions.quarter' }]);
      const note = out.nextStep!.note;
      expect(note, loc(ctx)).toContain(GROUPING_OFFER[loc(ctx)]);
      expect(note, loc(ctx)).toContain('sales orders');
      expect(note, loc(ctx)).toContain('query_records');
      expect(note, `${loc(ctx)} ⇒ no outright question`).not.toContain(GROUPING_ALONE[loc(ctx)]);
      expect(note.endsWith(ONLY_IF_NO_NUMBER[loc(ctx)]), `${loc(ctx)} ⇒ the condition closes the note`).toBe(true);
      expect(note.indexOf('query_records'), `${loc(ctx)} ⇒ fallback first`).toBeLessThan(note.indexOf(ONLY_IF_NO_NUMBER[loc(ctx)]));
      expect(note, loc(ctx)).not.toContain(ASK_BEFORE_COMPUTING[loc(ctx)]);
      // The control, same locale: with no unknown word beside it, the grouping candidate still asks outright which number.
      const alone = (await ask(['this quarter'], ctx)).nextStep!.note;
      expect(alone, `${loc(ctx)} ⇒ alone asks`).toContain(GROUPING_ALONE[loc(ctx)]);
      expect(alone, loc(ctx)).not.toContain(ONLY_IF_NO_NUMBER[loc(ctx)]);
      // And a word that equals a dimension beside the candidate is a second grouping, not a fallback: still asked outright.
      const groupings = (await ask(['this quarter', 'industry'], ctx)).nextStep!.note;
      expect(groupings, `${loc(ctx)} ⇒ two groupings ask`).toContain(GROUPING_ALONE[loc(ctx)]);
      expect(groupings, loc(ctx)).not.toContain(ONLY_IF_NO_NUMBER[loc(ctx)]);
      expect(groupings, loc(ctx)).not.toContain('query_records');
    }
  });

  // [#34996] The several-matches and measure-candidate questions are untouched
  // by the above: an unknown word beside them changes nothing about the ask.
  it('an unknown word beside a measure candidate does not remove the question about that candidate', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['销售', 'sales orders'], ctx);
      expect(out.nextStep, loc(ctx)).toMatchObject({ decision: 'candidates_only', terms: ['销售'] });
      expect(out.nextStep!.note, loc(ctx)).toContain(ASK_BEFORE_COMPUTING[loc(ctx)]);
      expect(out.nextStep!.note, loc(ctx)).toContain('query_records');
      // No grouping in the call: the which-number condition has nothing to be about.
      expect(out.nextStep!.note, loc(ctx)).not.toContain(ONLY_IF_NO_NUMBER[loc(ctx)]);
    }
  });
});

describe('[#34919] list_datasets nextStep — an incomplete catalogue says so (N4)', () => {
  it('a degraded read keeps nextStep over what it lists and ends the note by saying the catalogue was incomplete', async () => {
    const { service } = await bootWired();
    const whole = await service.datasetTools({ loadDatasets: loadCrm }).listDatasets({ terms: ['商机数'] }, ADMIN);
    const degraded = await service.datasetTools({
      loadDatasets: async () => ({ items: [CRM_OPPORTUNITY_METRICS], partial: true as const, warning: 'one source unavailable' }),
    }).listDatasets({ terms: ['商机数'] }, ADMIN);
    expectNextStepInvariants(degraded, ['商机数']);
    expect(degraded).toMatchObject({ partial: true, nextStep: { decision: 'one_measure', terms: ['商机数'] } });
    // The whole read's sentence, plus one closing sentence naming the warning.
    expect(degraded.nextStep!.note.startsWith(whole.nextStep!.note)).toBe(true);
    const added = degraded.nextStep!.note.slice(whole.nextStep!.note.length);
    expect(added).toContain('incomplete');
    expect(added).toContain('warning');
    expect(whole.nextStep!.note).not.toContain('incomplete');
  });

  it('a catalogue that could not be read at all answers no_measure for every word, and says the catalogue was incomplete', async () => {
    const { service } = await bootWired();
    const failed = await service.datasetTools({ loadDatasets: async () => { throw new Error('metadata loader down'); } })
      .listDatasets({ terms: ['商机数', '销售阶段'] }, ADMIN);
    expectNextStepInvariants(failed, ['商机数', '销售阶段']);
    expect(failed).toMatchObject({ datasets: [], partial: true, nextStep: { decision: 'no_measure', terms: ['商机数', '销售阶段'] } });
    expect(failed.nextStep!.note).toContain('incomplete');
  });

  it('an admission that could not be judged is a partial answer too, and its note says so', async () => {
    const { service } = await bootWired();
    vi.spyOn(service, 'admitDatasetCatalogEntry').mockImplementation(async () => ({ admitted: false, unresolved: true }) as never);
    const out = await service.datasetTools({ loadDatasets: loadCrm }).listDatasets({ terms: ['商机数'] }, ADMIN);
    expect(out).toMatchObject({ partial: true, nextStep: { decision: 'no_measure' } });
    expect(out.nextStep!.note).toContain('incomplete');
  });
});

describe('list_datasets with terms: a dataset the terms lead to nothing in comes back short', () => {
  async function ask(input: Record<string, unknown>, ctx: ExecutionContext = ADMIN, load: () => Promise<unknown> = loadCrm) {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: load as never }).listDatasets(input, ctx);
    expect(ListDatasetsOutputSchema.parse(out)).toEqual(out);
    // `shortNote` is there exactly when an entry is short.
    expect('shortNote' in out).toBe(out.datasets.some((d) => d.short !== undefined));
    return out;
  }
  const shortNames = (out: ListOut) => out.datasets.filter((d) => d.short !== undefined).map((d) => d.name);
  const SHORT_LINE_ITEMS = {
    name: 'crm_line_item_metrics',
    label: 'Line Item Metrics',
    object: 'crm_opportunity_line_item',
    short: { measures: ['Line Amount', 'Quantity'] },
    dimensions: [],
    measures: [],
    matches: [],
  };

  it('the matched dataset is the entry a call without terms lists; the other keeps its object and its measures\' labels', async () => {
    const whole = await ask({});
    expect(shortNames(whole)).toEqual([]);
    const out = await ask({ terms: ['商机数'] });
    expect(out.datasets).toEqual([{ ...whole.datasets[0], matches: [{ term: '商机数', member: 'measures.opp_count', matchedOn: 'synonym' }] }, SHORT_LINE_ITEMS]);
  });

  it('a match on a dimension alone keeps its dataset whole: the answer may be grouped by it', async () => {
    const out = await ask({ terms: ['product'] });
    expect(shortNames(out)).toEqual(['crm_opportunity_metrics']);
    expect(out.datasets[1].dimensions.map((d) => d.name)).toEqual(['product']);
  });

  it('a dataset with a candidate is whole, so the question can list what each reading is', async () => {
    const out = await ask({ terms: ['明细'] });
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(shortNames(out)).toEqual(['crm_opportunity_metrics']);
  });

  it('a term that leads nowhere leaves the client the object and the measures of every dataset, for the line the fallback adds', async () => {
    const out = await ask({ terms: ['库存周转'] });
    expect(out.nextStep!.decision).toBe('no_measure');
    expect(out.datasets.map((d) => [d.name, d.object, d.short!.measures])).toEqual([
      ['crm_opportunity_metrics', 'crm_opportunity', ['Opportunities', 'Total Amount', 'Avg Deal Size']],
      ['crm_line_item_metrics', 'crm_opportunity_line_item', ['Line Amount', 'Quantity']],
    ]);
  });

  it('a short entry says that members are withheld and names none of them', async () => {
    const [pipeline] = (await ask({ terms: ['库存周转'] }, ME, loadSaved)).datasets;
    expect(pipeline.membersWithheld).toBe(true);
    expect(pipeline.short).toEqual({ measures: ['营收', 'Deals'] });
    expect(JSON.stringify(pipeline)).not.toMatch(/Margin|Secret/);
  });

  it('an empty list of terms asks for the whole catalogue', async () => {
    expect(shortNames(await ask({ terms: [] }))).toEqual([]);
  });

  it('the note names the call that lists every entry whole, in each language the next step is written in', async () => {
    const notes = [];
    for (const ctx of FOUR_LOCALES) notes.push((await ask({ terms: ['商机数'] }, ctx)).shortNote!);
    expect(new Set(notes).size).toBe(FOUR_LOCALES.length);
    for (const note of notes) for (const word of ['`short`', 'list_datasets', 'terms']) expect(note).toContain(word);
  });
});

describe('[#34919] the sentences are in the caller\'s language, by the user-text ladder', () => {
  it('reads the request locale, then the workspace default, through the platform locale table; en below both', () => {
    expect(datasetToolSentenceLocale(['zh-CN'])).toBe('zh-Hans');
    expect(datasetToolSentenceLocale(['zh-TW'])).toBe('zh-Hant');
    expect(datasetToolSentenceLocale(['zh-Hant-HK'])).toBe('zh-Hant');
    expect(datasetToolSentenceLocale(['ja-JP'])).toBe('ja');
    expect(datasetToolSentenceLocale(['en-GB'])).toBe('en');
    // A language with no sentences takes the next rung: the workspace default, then en.
    expect(datasetToolSentenceLocale(['fr-FR', 'ja-JP'])).toBe('ja');
    expect(datasetToolSentenceLocale(['fr-FR'])).toBe('en');
    expect(datasetToolSentenceLocale([])).toBe('en');
  });

  it('the executor writes the note for the context\'s locale, then its workspace default', async () => {
    const { service } = await bootWired();
    const tools = service.datasetTools({ loadDatasets: loadCrm });
    const notes: Record<string, string> = {};
    for (const [key, ctx] of Object.entries({
      en: ADMIN,
      zh: { ...ADMIN, locale: 'zh-CN' },
      hant: { ...ADMIN, locale: 'zh-TW' },
      ja: { ...ADMIN, locale: 'ja-JP' },
      frThenJa: { ...ADMIN, locale: 'fr-FR', workspaceLocale: 'ja-JP' },
    } as Record<string, ExecutionContext>)) {
      const out = await tools.listDatasets({ terms: ['deal value'] }, ctx);
      expect(out.nextStep!.decision).toBe('several_measures');
      notes[key] = out.nextStep!.note;
    }
    expect(new Set([notes.en, notes.zh, notes.hant, notes.ja]).size).toBe(4);
    expect(notes.frThenJa).toBe(notes.ja);
    // Every language still names both members by label and dataset label.
    for (const note of Object.values(notes)) {
      for (const label of ['Total Amount', 'Opportunity Metrics', 'Line Amount', 'Line Item Metrics']) expect(note).toContain(label);
    }
  });
});

describe('[#34919] query_dataset sourceLine — the provenance as one finished line', () => {
  it('is composed from the answer\'s provenance, in the caller\'s language, and parses', async () => {
    const { service } = await bootWired([{ stage: 'won', revenue: 100 }]);
    const tools = service.datasetTools({ loadDatasets: loadSaved });
    const out = await tools.queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'], dimensions: ['stage'] } }, ME);
    expect(out.sourceLine).toBe(composeDatasetSourceLine(out.provenance, ['zh-CN']));
    for (const label of ['营收', '销售分析', 'Stage']) expect(out.sourceLine).toContain(label);
    const admin = await tools.queryDataset({ datasetName: 'pipeline', selection: { measures: ['revenue'] } }, ADMIN);
    expect(admin.sourceLine).toBe(composeDatasetSourceLine(admin.provenance, []));
    for (const label of ['Revenue', 'Pipeline']) expect(admin.sourceLine).toContain(label);
    for (const answer of [out, admin]) expect(QueryDatasetOutputSchema.safeParse(answer).success).toBe(true);
  });

  it('names no member the caller was not admitted to (N5): a withheld measure is refused before any line exists', async () => {
    const { service } = await bootWired([{ stage: 'won', opp_count: 3 }]);
    const tools = service.datasetTools({ loadDatasets: loadCrm });
    const out = await tools.queryDataset({ datasetName: 'crm_opportunity_metrics', selection: { measures: ['opp_count'], dimensions: ['stage'] } }, REP);
    for (const label of ['Opportunities', 'Opportunity Metrics', 'Stage']) expect(out.sourceLine).toContain(label);
    for (const word of WITHHELD_WORDS) expect(out.sourceLine).not.toContain(word);
    await expect(tools.queryDataset({ datasetName: 'crm_opportunity_metrics', selection: { measures: ['total_amount'] } }, REP))
      .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });
});

/**
 * [#47750] A measure that is an amount is written with its currency in the line:
 * the code its result column carries, or that the organization has set none,
 * which the column has no way to say. What is pinned is the code and what it
 * stands beside, never the words for "not set".
 */
describe('[#47750] query_dataset sourceLine — the currency of a measure that is an amount', () => {
  const MEASURES = ['total_amount', 'opp_count'];
  const CNY_METRICS = {
    ...CRM_OPPORTUNITY_METRICS,
    measures: [
      ...CRM_OPPORTUNITY_METRICS.measures,
      { name: 'booked', label: 'Booked', aggregate: 'sum', field: 'amount', currency: 'CNY' },
      { name: 'size_ratio', label: 'Size ratio', derived: { op: 'ratio', of: ['total_amount', 'avg_amount'] } },
    ],
  };
  async function ask(
    organizationCurrency: DatasetToolsDeps['organizationCurrency'],
    context: ExecutionContext = ADMIN,
    measures: string[] = MEASURES,
  ) {
    const { service } = await bootWired([{ total_amount: 30, avg_amount: 15, opp_count: 2, booked: 30 }]);
    const tools = service.datasetTools({ loadDatasets: async () => [CNY_METRICS], ...(organizationCurrency ? { organizationCurrency } : {}) });
    const out = await tools.queryDataset({ datasetName: 'crm_opportunity_metrics', selection: { measures } }, context);
    expect(QueryDatasetOutputSchema.safeParse(out).success).toBe(true);
    return { line: out.sourceLine!, currencies: (out.fields ?? []).map((f) => f.currency) };
  }

  it('names the organization\'s currency beside the amount and nothing beside the count, as the columns do', async () => {
    const read = vi.fn(async () => 'USD');
    const { line, currencies } = await ask(read, { ...ADMIN, currency: 'EUR' } as ExecutionContext);
    expect(currencies).toEqual(['EUR', undefined]);
    expect(line).toMatch(/Total Amount\W+EUR\W+Opportunities \(dataset/);
    // The column already has it, so the setting is not asked for.
    expect(read).not.toHaveBeenCalled();
  });

  it('says that none is set, in every language, and only when that is known', async () => {
    const unset = new Set<string>();
    for (const context of FOUR_LOCALES) {
      const silent = (await ask(undefined, context)).line;
      const { line, currencies } = await ask(async () => null, context);
      expect(currencies).toEqual([undefined, undefined]);
      expect(line.length).toBeGreaterThan(silent.length);
      unset.add(line.replace(/^.*Total Amount/, ''));
      for (const unknown of [async () => undefined, async () => { throw new Error('settings down'); }]) {
        expect((await ask(unknown, context)).line).toBe(silent);
      }
    }
    expect(unset.size).toBe(4);
  });

  it('a measure keeps the currency it declares, and a ratio of amounts has none', async () => {
    const { line } = await ask(async () => null, ADMIN, ['booked', 'size_ratio']);
    expect(line).toMatch(/Booked\W+CNY\W+Size ratio \(dataset/);
  });
});

/**
 * [#48112] "None set" is said once for several measures, so it no longer takes
 * the filter's room, and the closing words stand whole. The words are read out
 * of a short line of the same language, never pinned.
 */
describe('[#48112] query_dataset sourceLine — several amounts with no currency', () => {
  const LABELS = ['Deal Value', 'Net Amount', 'Booked Amount', 'Discount', 'Tax Amount', 'Shipping', 'Margin', 'Commission'];
  type Provenance = Parameters<typeof composeDatasetSourceLine>[0];
  const provenanceOf = (labels: readonly string[], extra: Partial<Provenance> = {}): Provenance => ({
    dataset: { name: 'deals', label: 'Deals' },
    measures: labels.map((label) => ({ name: label, label })),
    scope: 'visible_to_you',
    ...extra,
  }) as Provenance;
  const LONG_FILTER = { stage: { $in: Array.from({ length: 60 }, (_, i) => `stage-${i}`) } };

  for (const { locale = 'en' } of FOUR_LOCALES) {
    const line = (provenance: Provenance, unset: readonly string[] = []) =>
      composeDatasetSourceLine(provenance, [locale], new Map<string, string | null>([...unset.map((l) => [l, null] as const), ['Fee', 'USD']]));
    const open = line(provenanceOf(['#'], { scope: 'all_records' }));
    const closing = line(provenanceOf(['#'])).slice(open.length);
    const plain = open.slice(open.indexOf('#') + 1);
    const notSet = line(provenanceOf(['#'], { scope: 'all_records' }), ['#'])
      .slice(open.indexOf('#') + 1, -plain.length).replace(/^[\s(（]+|[)）]$/g, '');

    for (const amounts of [4, 5, 8]) {
      for (const mixed of [false, true]) {
        it(`${locale}: ${amounts} amounts${mixed ? ', a count and a USD amount' : ''}, grouped and filtered or not`, () => {
          const unset = LABELS.slice(0, amounts);
          const labels = [...(mixed ? ['Count', 'Fee'] : []), ...unset];
          for (const extra of [{}, { dimensions: [{ name: 'stage', label: 'Stage' }] }] as Partial<Provenance>[]) {
            const whole = line(provenanceOf(labels, extra), unset);
            const filtered = line(provenanceOf(labels, { ...extra, runtimeFilter: LONG_FILTER }), unset);
            for (const text of [whole, filtered]) {
              expect(text.endsWith(closing)).toBe(true);
              expect(text.split(notSet)).toHaveLength(2);
              for (const label of labels) expect(text).toContain(label);
              // Named only where the line has a measure it does not hold for.
              const said = text.slice(text.indexOf(notSet), -closing.length);
              for (const label of unset) expect(said.includes(label)).toBe(mixed);
              expect(said).not.toContain('Fee');
            }
            if (!mixed || amounts < 8) expect(Array.from(filtered).length).toBeLessThanOrEqual(280);
            // The filter has room for what it compares, not for its mark alone.
            if (!mixed) expect(filtered).toContain('{"stage":{"$in":["stage-0"');
          }
        });
      }
    }
  }
});

/**
 * [#42678] The caller's `runtimeFilter` is in the line. Two figures computed
 * under two filters used to be cited by one identical sentence. The filter is
 * read back out of the line as the JSON it is written in, so what is pinned is
 * what the clause says, never the words around it.
 */
describe('[#42678] query_dataset sourceLine — the filter the figure was computed under', () => {
  const DEALS = {
    name: 'deals',
    label: 'Deals',
    object: 'crm_opportunity',
    dimensions: [
      { name: 'phase', label: { en: 'Sales stage', 'zh-CN': '销售阶段' }, field: 'stage', type: 'string' },
      { name: 'close_date', label: 'Close date', field: 'close_date', type: 'date', dateGranularity: 'month' },
      { name: 'account', label: 'Sales stage', field: 'account', type: 'string' },
    ],
    measures: [{ name: 'deal_count', label: 'Deal count', aggregate: 'count' }],
  };
  const MONTHLY = {
    ...DEALS,
    name: 'deals_monthly',
    dimensions: [
      { name: 'close_month', label: 'Close month', field: 'close_date', type: 'date', dateGranularity: 'month' },
      { name: 'stage', label: 'Account stage', field: 'account', type: 'string' },
    ],
  };
  const ask = async (runtimeFilter: Record<string, unknown> | undefined, ctx: ExecutionContext = ADMIN, datasetName = 'deals') => {
    const { service } = await bootWired([{ deal_count: 3 }]);
    const out = await service.datasetTools({ loadDatasets: async () => [DEALS, MONTHLY] }).queryDataset(
      { datasetName, selection: { measures: ['deal_count'], ...(runtimeFilter ? { runtimeFilter } : {}) } },
      ctx,
    );
    expect(QueryDatasetOutputSchema.safeParse(out).success).toBe(true);
    // The structured echo stays the caller's own words, whatever the line shows.
    expect(out.provenance.runtimeFilter).toEqual(runtimeFilter);
    return out.sourceLine!;
  };
  const filterIn = (line: string): unknown => JSON.parse(line.slice(line.indexOf('{')));

  it('two filters read as two sources, each field by its label, operators and date tokens as sent', async () => {
    const quarter = await ask({ close_date: { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' } });
    const won = await ask({ stage: 'won' });
    expect(filterIn(quarter)).toEqual({ 'Close date': { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' } });
    expect(filterIn(won)).toEqual({ 'Sales stage': 'won' });
    expect(quarter).not.toBe(won);
  });

  it('without a filter, or with an empty one, the line is what it was', async () => {
    const bare = await ask(undefined);
    expect(bare).not.toContain('{');
    expect(await ask({})).toBe(bare);
    expect((await ask({ stage: 'won' })).startsWith(bare)).toBe(true);
  });

  it('labels the fields inside $and, $or and $not, and leaves the values alone', async () => {
    const line = await ask({
      $and: [{ stage: { $in: ['won', 'stage'] } }, { $or: [{ close_date: { $null: true } }, { $not: { amount: { $lt: 10 } } }] }],
    });
    expect(filterIn(line)).toEqual({
      $and: [{ 'Sales stage': { $in: ['won', 'stage'] } }, { $or: [{ 'Close date': { $null: true } }, { $not: { amount: { $lt: 10 } } }] }],
    });
  });

  it('says it in every language, the condition itself unchanged', async () => {
    const lines = await Promise.all(FOUR_LOCALES.map((ctx) => ask({ close_date: { $gte: '2026-07-01' } }, ctx)));
    for (const line of lines) expect(filterIn(line)).toEqual({ 'Close date': { $gte: '2026-07-01' } });
    expect(new Set(lines).size).toBe(FOUR_LOCALES.length);
    // A field's label is read in the caller's language, as a selected dimension's is.
    expect(filterIn(await ask({ stage: 'won' }, FOUR_LOCALES[1]))).toEqual({ 销售阶段: 'won' });
  });

  it('a field keeps its own name where a dimension label would say something else', async () => {
    // `close_month` groups the date; `stage` here is a dimension over another field.
    expect(filterIn(await ask({ close_date: { $gte: '2026-07-01' }, stage: 'won' }, ADMIN, 'deals_monthly')))
      .toEqual({ close_date: { $gte: '2026-07-01' }, stage: 'won' });
    // Two fields one label would merge both keep their names.
    expect(filterIn(await ask({ $and: [{ stage: 'won' }, { account: 'a1' }] }))).toEqual({ $and: [{ stage: 'won' }, { account: 'a1' }] });
  });

  it('a filter too long for the line is cut, visibly, and nothing else is', async () => {
    const bare = await ask(undefined);
    const line = await ask({ stage: { $in: Array.from({ length: 80 }, (_, i) => `阶段_${i}`) } });
    expect(Array.from(line)).toHaveLength(280);
    expect(line.startsWith(bare)).toBe(true);
    expect(line).toContain('{"Sales stage":{"$in":["阶段_0"');
    expect(line.endsWith('…')).toBe(true);
  });

  /**
   * [#43847] The labels the line writes are in `provenance.filterFields`, which
   * the in-product chat draws, under the same admission and ambiguity rules.
   */
  describe('provenance.filterFields states the labels the line writes', () => {
    const answer = async (runtimeFilter: Record<string, unknown> | undefined, options: { ctx?: ExecutionContext; datasetName?: string; withhold?: string } = {}) => {
      const { ctx = ADMIN, datasetName = 'deals', withhold } = options;
      const { service } = await bootWired([{ deal_count: 3 }]);
      // `withhold`: the caller is admitted to every member but this dimension, and the query is answered.
      const analytics = withhold === undefined ? service : Object.create(service, {
        admitDatasetCatalogEntry: {
          value: async (...args: Parameters<AnalyticsService['admitDatasetCatalogEntry']>) => {
            const admission = await service.admitDatasetCatalogEntry(...args);
            if (!admission.admitted) return admission;
            return { ...admission, dimensions: new Set([...admission.dimensions].filter((name) => name !== withhold)), withheld: true };
          },
        },
      });
      const out = await createDatasetTools({ analytics, loadDatasets: async () => [DEALS, MONTHLY] }).queryDataset(
        { datasetName, selection: { measures: ['deal_count'], ...(runtimeFilter ? { runtimeFilter } : {}) } },
        ctx,
      );
      expect(QueryDatasetOutputSchema.safeParse(out).success).toBe(true);
      // One source for both: the line is what `provenance` alone composes.
      expect(out.sourceLine).toBe(composeDatasetSourceLine(out.provenance, [ctx.locale]));
      return { provenance: out.provenance, filterFields: out.provenance.filterFields, line: out.sourceLine! };
    };
    const STAGE = { name: 'stage', label: 'Sales stage' };
    const CLOSE = { name: 'close_date', label: 'Close date' };

    it('the dimension named for the field, and the one dimension over it, in the order the filter names them', async () => {
      const { filterFields, provenance, line } = await answer({ stage: 'won', close_date: '{today}', amount: { $gt: 1 } });
      expect(filterFields).toEqual([STAGE, CLOSE]);
      // The filter itself stays the caller's words, and no dimension it does not name is told.
      expect(provenance.runtimeFilter).toEqual({ stage: 'won', close_date: '{today}', amount: { $gt: 1 } });
      expect(filterIn(line)).toEqual({ 'Sales stage': 'won', 'Close date': '{today}', amount: { $gt: 1 } });
      expect(JSON.stringify((await answer({ stage: 'won' })).provenance)).not.toContain('Close date');
    });

    it('is read at the caller\'s locale', async () => {
      expect((await answer({ stage: 'won' }, { ctx: ME })).filterFields).toEqual([{ name: 'stage', label: '销售阶段' }]);
    });

    it('a field inside $and, $or and $not is listed, once', async () => {
      const { filterFields } = await answer({
        $and: [{ stage: 'won' }, { $or: [{ close_date: { $null: true } }, { $not: { stage: { $in: ['stage', 'account'] } } }] }],
      });
      expect(filterFields).toEqual([STAGE, CLOSE]);
    });

    it('is absent where nothing may be listed: no filter, an empty one, a field no dimension labels, a period-grouped dimension of another name, two fields that would read the same', async () => {
      const nothing: Array<[Record<string, unknown> | undefined, string?]> = [
        [undefined],
        [{}],
        [{ amount: { $gt: 1 } }],
        // `close_month` groups the date; `stage` here is a dimension over another field.
        [{ close_date: { $gte: '2026-07-01' }, stage: 'won' }, 'deals_monthly'],
        [{ $and: [{ stage: 'won' }, { account: 'a1' }] }],
      ];
      for (const [filter, datasetName] of nothing) {
        const { provenance } = await answer(filter, { datasetName });
        expect(Object.keys(provenance), JSON.stringify(filter)).not.toContain('filterFields');
      }
      // CONTROL: the same dataset labels the field its one dimension reads.
      expect((await answer({ account: 'a1' }, { datasetName: 'deals_monthly' })).filterFields).toEqual([{ name: 'account', label: 'Account stage' }]);
    });

    it('a label of a dimension the caller is not admitted to is never told, in the block or the line', async () => {
      const filter = { stage: 'won', close_date: '{today}' };
      const { filterFields, provenance, line } = await answer(filter, { withhold: 'phase' });
      expect(filterFields).toEqual([CLOSE]);
      expect(JSON.stringify(provenance) + line).not.toContain('Sales stage');
      // CONTROL: the caller admitted to it is told.
      expect((await answer(filter)).filterFields).toEqual([STAGE, CLOSE]);
    });
  });
});

/**
 * [#45042] A select value the filter compares reads by its option's label, in
 * the caller's language, in `sourceLine` and in `provenance.filterFields`, over
 * the plugin's own translator and a real engine. `provenance.runtimeFilter`
 * stays the filter as sent.
 */
describe('[#45042] query_dataset — the select values of the filter by their option labels', () => {
  const DEAL = 'os_opt_deal';
  const ACCOUNT = 'os_opt_account';
  const option = (value: string, label: string) => ({ value, label });
  const FIELDS: Record<string, Record<string, Record<string, unknown>>> = {
    [DEAL]: {
      stage: {
        name: 'stage',
        type: 'select',
        options: [
          option('prospecting', 'Prospecting'),
          option('needs_analysis', 'Needs Analysis'),
          option('closed_won', 'Closed'),
          option('closed_lost', 'Closed'),
          option('swapped', 'prospecting'),
        ],
      },
      channels: { name: 'channels', label: 'Channels', type: 'multiselect', options: [option('web', 'Website'), option('phone', 'Phone call')] },
      regions: { name: 'regions', label: 'Sales regions', type: 'select', multiple: true, options: [option('emea', 'Europe')] },
      priority: { name: 'priority', label: 'Priority', type: 'select', options: [option('p_high', 'High')] },
      note: { name: 'note', label: 'Internal note', type: 'text' },
      title: { name: 'title', type: 'text' },
      account: { name: 'account', label: 'Customer', type: 'lookup', reference: ACCOUNT },
    },
    [ACCOUNT]: {
      tier: { name: 'tier', type: 'select', options: [option('key_account', 'Key Account')] },
      segment: { name: 'segment', label: 'Segment', type: 'select', options: [option('smb', 'Small business')] },
    },
  };
  const DEALS = {
    name: 'opt_deals',
    label: 'Deals',
    object: DEAL,
    include: ['account'],
    dimensions: [
      { name: 'stage', label: { en: 'Stage', 'zh-CN': '阶段' }, field: 'stage', type: 'string' },
      // Authoring refuses a dimension over a field that stores several values
      // (`dimension-json-stored-field-refused`); a dataset saved before that rule
      // may hold one, and its label is the dataset's.
      { name: 'regions', label: 'Regions', field: 'regions', type: 'string' },
      { name: 'title', label: 'Title', field: 'title', type: 'string' },
      { name: 'account', label: 'Account', field: 'account', type: 'lookup' },
      { name: 'tier', label: 'Account tier', field: 'account.tier', type: 'string' },
    ],
    measures: [{ name: 'deal_count', label: 'Deal count', aggregate: 'count' }],
  };
  const ZH_BUNDLE = {
    objects: {
      [DEAL]: { label: '商机', fields: { stage: { label: '阶段', options: { prospecting: '初步接触', needs_analysis: '需求分析' } }, channels: { label: '渠道', options: { web: '官网', phone: '电话' } }, priority: { label: '优先级', options: { p_high: '高' } }, account: { label: '客户' } } },
      [ACCOUNT]: { label: '客户', fields: { tier: { label: '级别', options: { key_account: '重点客户' } }, segment: { label: '细分', options: { smb: '小微企业' } } } },
    },
  };
  const i18n = {
    getLocales: () => ['en', 'zh-CN'],
    getDefaultLocale: () => 'en',
    getTranslations: (locale: string) => (locale === 'zh-CN' ? ZH_BUNDLE : {}),
    t: (key: string) => key,
  };
  const names = (object: string) => ['id', ...Object.keys(FIELDS[object] ?? {})];
  /** `u_narrow` may read every object, and none of these fields. */
  const HIDDEN = ['channels', 'regions', 'priority', 'note', 'segment'];
  const served = (object: string, ctx?: ExecutionContext) =>
    names(object).filter((n) => ctx?.userId !== 'u_narrow' || !HIDDEN.includes(n));
  const openSecurity = {
    getReadFilter: async () => undefined,
    canReadObject: () => true,
    getReadableFields: async (object: string, ctx?: ExecutionContext) => served(object, ctx),
    getQueryableFields: async (object: string, ctx?: ExecutionContext) => served(object, ctx),
  };
  const EN = { userId: 'u_admin', tenantId: 'org_a', locale: 'en' } as ExecutionContext;
  const ZH = { ...EN, locale: 'zh-CN' } as ExecutionContext;
  /** The plugin's own service over the engine, with `services` beside it. */
  const wired = async (services: Record<string, unknown>) => {
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => ({ data: engine, i18n, ...services } as Record<string, unknown>)[name] ?? registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: tgQuiet,
    } as never);
    return registered.analytics as AnalyticsService;
  };
  let engine: ObjectQL;
  let service: AnalyticsService;

  beforeAll(async () => {
    engine = new ObjectQL({ logger: tgQuiet } as never);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never) as never, true);
    await engine.init();
    for (const [name, fields] of Object.entries(FIELDS)) {
      engine.registry.registerObject({ name, label: name, fields } as never, '@objectstack/service-analytics');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    await engine.insert(ACCOUNT, { id: 'a1', tier: 'key_account', segment: 'smb' } as never);
    await engine.insert(DEAL, { id: 'd1', stage: 'needs_analysis', account: 'a1', channels: ['web', 'phone'], regions: ['emea'], priority: 'p_high', note: 'vip' } as never);
    await engine.insert(DEAL, { id: 'd2', stage: 'prospecting', channels: ['phone'] } as never);
    service = await wired({ security: openSecurity });
  });
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  /** What `describe_object` shows for a field, in the caller's language, as the bridges read it. */
  const readFieldLabel: DatasetToolsDeps['readFieldLabel'] = async (object, field, ctx) => {
    if (!served(object, ctx).includes(field)) return { authored: undefined, translated: undefined };
    const def = FIELDS[object]?.[field] as { label?: string; options?: Array<{ value: string; label: string }> } | undefined;
    const bundle = (i18n.getTranslations(ctx?.locale ?? 'en') as {
      objects?: Record<string, { fields: Record<string, { label?: string; options?: Record<string, string> }> }>;
    }).objects?.[object]?.fields[field];
    return {
      authored: def?.label,
      translated: bundle?.label ?? def?.label,
      ...(def?.options ? { options: def.options.map((o) => option(o.value, bundle?.options?.[o.value] ?? o.label)) } : {}),
    };
  };

  const ask = async (
    runtimeFilter: Record<string, unknown>,
    ctx: ExecutionContext = EN,
    analytics: AnalyticsService = service,
    deps: Partial<DatasetToolsDeps> = { readFieldLabel },
  ) => {
    const out = await createDatasetTools({ analytics, loadDatasets: async () => [DEALS], ...deps }).queryDataset(
      { datasetName: 'opt_deals', selection: { measures: ['deal_count'], runtimeFilter } },
      ctx,
    );
    // The published contract keeps every member the tool answers.
    expect(QueryDatasetOutputSchema.parse(out).provenance).toEqual(out.provenance);
    expect(out.provenance.runtimeFilter).toEqual(runtimeFilter);
    // One source for both faces: the line is what `provenance` alone composes.
    expect(out.sourceLine).toBe(composeDatasetSourceLine(out.provenance, [ctx.locale]));
    const line = out.sourceLine!;
    return {
      fields: out.provenance.filterFields,
      shown: JSON.parse(line.slice(line.indexOf('{'), line.lastIndexOf('}') + 1)) as unknown,
      count: out.rows[0]?.deal_count,
      out,
    };
  };

  it('an equals and an in condition read by the option labels, in English and in Chinese', async () => {
    const filter = { stage: { $in: ['prospecting', 'needs_analysis'] } };
    const zh = await ask(filter, ZH);
    expect(zh.shown).toEqual({ 阶段: { $in: ['初步接触', '需求分析'] } });
    expect(zh.fields).toEqual([{ name: 'stage', label: '阶段', options: [option('prospecting', '初步接触'), option('needs_analysis', '需求分析')] }]);
    expect((await ask({ stage: 'needs_analysis' }, ZH)).shown).toEqual({ 阶段: '需求分析' });

    const en = await ask({ stage: 'needs_analysis' });
    expect(en.shown).toEqual({ Stage: 'Needs Analysis' });
    expect(en.fields).toEqual([{ name: 'stage', label: 'Stage', options: [option('needs_analysis', 'Needs Analysis')] }]);
    // The filter that ran is the one sent: a label never reaches the query.
    expect([zh.count, en.count]).toEqual([2, 1]);
  });

  it('$eq, $ne and $nin compare whole values too, inside $and, $or and $not; each option is listed once', async () => {
    const { shown, fields } = await ask({
      $and: [
        { stage: { $ne: 'needs_analysis' } },
        { $or: [{ stage: { $eq: 'needs_analysis' } }, { $not: { stage: { $nin: ['needs_analysis', 'on_hold'] } } }] },
      ],
    });
    expect(shown).toEqual({
      $and: [
        { Stage: { $ne: 'Needs Analysis' } },
        { $or: [{ Stage: { $eq: 'Needs Analysis' } }, { $not: { Stage: { $nin: ['Needs Analysis', 'on_hold'] } } }] },
      ],
    });
    // `on_hold` is no option: it is shown as sent and not listed.
    expect(fields).toEqual([{ name: 'stage', label: 'Stage', options: [option('needs_analysis', 'Needs Analysis')] }]);
  });

  it('a value whose label would read as another value keeps its own spelling', async () => {
    // Two options labelled "Closed"; `swapped` is labelled as `prospecting` is stored.
    const { shown, fields } = await ask({ stage: { $in: ['closed_won', 'closed_lost', 'swapped', 'prospecting'] } });
    expect(shown).toEqual({ Stage: { $in: ['closed_won', 'closed_lost', 'swapped', 'Prospecting'] } });
    expect(fields).toEqual([{ name: 'stage', label: 'Stage', options: [option('prospecting', 'Prospecting')] }]);
    // Also where the filter names only one of the two.
    expect((await ask({ stage: 'closed_won' })).shown).toEqual({ Stage: 'closed_won' });
    // And where the label is a value the filter compares beside it.
    expect((await ask({ stage: { $in: ['needs_analysis', 'Needs Analysis'] } })).fields).toEqual([{ name: 'stage', label: 'Stage' }]);
  });

  it('the text of a $contains and a field with no options are left as sent', async () => {
    const { shown, fields } = await ask({ stage: { $contains: 'needs_analysis' }, title: 'needs_analysis' });
    expect(shown).toEqual({ Stage: { $contains: 'needs_analysis' }, Title: 'needs_analysis' });
    expect(fields).toEqual([{ name: 'stage', label: 'Stage' }, { name: 'title', label: 'Title' }]);
  });

  it('[#45369] on a multi-value field $contains names one option, which reads by its label, in English and in Chinese', async () => {
    const filter = { channels: { $contains: 'web' } };
    const en = await ask(filter);
    expect(en.shown).toEqual({ Channels: { $contains: 'Website' } });
    expect(en.fields).toEqual([{ name: 'channels', label: 'Channels', options: [option('web', 'Website')] }]);
    const zh = await ask(filter, ZH);
    expect(zh.shown).toEqual({ 渠道: { $contains: '官网' } });
    expect(zh.fields).toEqual([{ name: 'channels', label: '渠道', options: [option('web', '官网')] }]);
    expect([en.count, zh.count]).toEqual([1, 1]);

    // Any of two, none of one, and a value that is no option.
    const { shown, fields, count } = await ask({
      $and: [
        { $or: [{ channels: { $contains: 'web' } }, { channels: { $contains: 'phone' } }] },
        { channels: { $notContains: 'fax' } },
      ],
    });
    expect(shown).toEqual({
      $and: [
        { $or: [{ Channels: { $contains: 'Website' } }, { Channels: { $contains: 'Phone call' } }] },
        { Channels: { $notContains: 'fax' } },
      ],
    });
    expect(fields).toEqual([{ name: 'channels', label: 'Channels', options: [option('web', 'Website'), option('phone', 'Phone call')] }]);
    expect(count).toBe(2);
    // A select declared `multiple` stores a list too; a dimension that reads it names it.
    expect((await ask({ regions: { $contains: 'emea' } })).shown).toEqual({ Regions: { $contains: 'Europe' } });
    // The engine takes no equality on such a field, so no other operator names one.
    await expect(ask({ channels: { $in: ['web', 'phone'] } })).rejects.toThrow(/multi-value/);
  });

  it('[#45539] a field that no dimension reads is named by its own label, and a select value of it by its option\'s, in English and in Chinese', async () => {
    const filter = { priority: 'p_high', note: { $contains: 'vip' }, stage: 'needs_analysis' };
    const en = await ask(filter);
    expect(en.shown).toEqual({ Priority: 'High', 'Internal note': { $contains: 'vip' }, Stage: 'Needs Analysis' });
    expect(en.fields).toEqual([
      { name: 'priority', label: 'Priority', options: [option('p_high', 'High')] },
      { name: 'note', label: 'Internal note' },
      { name: 'stage', label: 'Stage', options: [option('needs_analysis', 'Needs Analysis')] },
    ]);
    const zh = await ask(filter, ZH);
    expect(zh.shown).toEqual({ 优先级: '高', 'Internal note': { $contains: 'vip' }, 阶段: '需求分析' });
    expect([en.count, zh.count]).toEqual([1, 1]);
    // The text a `$contains` looks for on a single-choice field is no option.
    expect((await ask({ priority: { $contains: 'p_high' } })).shown).toEqual({ Priority: { $contains: 'p_high' } });
  });

  it('[#45539] a relationship path that no dimension reads is named by the labels along it', async () => {
    const en = await ask({ 'account.segment': 'smb' });
    expect(en.fields).toEqual([{ name: 'account.segment', label: 'Customer.Segment', options: [option('smb', 'Small business')] }]);
    const zh = await ask({ 'account.segment': 'smb' }, ZH);
    expect(zh.shown).toEqual({ '客户.细分': '小微企业' });
    expect([en.count, zh.count]).toEqual([1, 1]);
  });

  it('[#45539] the options come from what the caller is served; a field they are not served, or a fault, stays as sent', async () => {
    const warn = vi.fn();
    const filter = { priority: 'p_high' };
    const via = (read: DatasetToolsDeps['readFieldLabel']) => ask(filter, EN, service, { readFieldLabel: read, logger: { warn } });
    // Named by the served options, never by the declared ones beside them.
    expect((await via(async () => ({ authored: 'Priority', options: [option('p_high', 'Urgent')] }))).shown).toEqual({ Priority: 'Urgent' });
    expect((await via(async () => ({ authored: 'Priority', options: [] }))).shown).toEqual({ Priority: 'p_high' });
    // Served with no label: by its name.
    expect((await via(async () => ({ options: [option('p_high', 'High')] }))).fields)
      .toEqual([{ name: 'priority', label: 'priority', options: [option('p_high', 'High')] }]);
    // The object is not served, the field is not served, the read fails.
    for (const read of [async () => undefined, async () => ({}), async () => { throw new Error('metadata down'); }]) {
      const { fields, shown, count, out } = await via(read);
      expect([fields, shown, count]).toEqual([undefined, filter, 1]);
      expect(JSON.stringify(out)).not.toContain('High');
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('metadata down'));
  });

  it('[#45539] a host whose read leaves the options out, or that reads no label, names the values by the declared options', async () => {
    const filter = { priority: 'p_high', channels: { $contains: 'web' }, note: 'vip' };
    const older = await ask(filter, EN, service, { readFieldLabel: async (object, field) => ({ authored: FIELDS[object][field].label }) });
    expect(older.shown).toEqual({ Priority: 'High', Channels: { $contains: 'Website' }, 'Internal note': 'vip' });
    const none = await ask(filter, EN, service, {});
    expect(none.shown).toEqual({ priority: 'High', channels: { $contains: 'Website' }, note: 'vip' });
  });

  it('[#45539] each field that no dimension reads costs one read of its label, and a hop of a path one more', async () => {
    const read = vi.fn(readFieldLabel);
    const reading = { readFieldLabel: read };
    const reads = () => read.mock.calls.map(([object, field]) => [object, field]);
    await ask({ stage: 'needs_analysis', title: 'x', regions: { $contains: 'emea' }, 'account.tier': 'key_account' }, EN, service, reading);
    expect(reads()).toEqual([]);
    await ask({ $or: [{ channels: { $contains: 'web' } }, { channels: { $contains: 'phone' } }, { priority: 'p_high' }] }, EN, service, reading);
    expect(reads()).toEqual([[DEAL, 'channels'], [DEAL, 'priority']]);
    read.mockClear();
    await ask({ 'account.segment': 'smb' }, EN, service, reading);
    expect(reads()).toEqual([[DEAL, 'account'], [ACCOUNT, 'segment']]);
  });

  it('[#45539] a field whose label another field of the filter reads by keeps its name, and takes no label from the other', async () => {
    const same = { readFieldLabel: async () => ({ authored: 'Stage', options: [option('p_high', 'High')] }) };
    const one = await ask({ priority: 'p_high', stage: 'needs_analysis' }, EN, service, same);
    expect(one.shown).toEqual({ priority: 'p_high', Stage: 'Needs Analysis' });
    // Two that share a label of their own: neither is named.
    const two = await ask({ priority: 'p_high', note: 'vip' }, EN, service, same);
    expect([two.fields, two.shown]).toEqual([undefined, { priority: 'p_high', note: 'vip' }]);
    // A label that is the name of another field of the filter.
    const named = await ask({ priority: 'p_high', note: 'vip' }, EN, service, {
      readFieldLabel: async (_object, field) => (field === 'priority' ? { authored: 'note' } : undefined),
    });
    expect(named.shown).toEqual({ priority: 'p_high', note: 'vip' });
  });

  it('[#45539] where no answer comes about the fields a caller may read, a field of the filter stays as sent', async () => {
    const silent = await wired({});
    const filter = { priority: 'p_high', 'account.segment': 'smb' };
    const { fields, shown, count } = await ask(filter, EN, silent);
    expect([fields, shown, count]).toEqual([undefined, filter, 1]);
    // A dimension's label is the dataset's own; the option's is the field's.
    expect((await ask({ stage: 'needs_analysis' }, EN, silent)).shown).toEqual({ Stage: 'needs_analysis' });
  });

  describe('[#45539] a filter names a field only to a caller the field readers admit to it', () => {
    const WRITTEN: Record<string, unknown> = {
      // No dimension reads these.
      channels: { $contains: 'web' }, priority: 'p_high', note: { $contains: 'vip' }, 'account.segment': 'smb',
      // A dimension reads these.
      regions: { $contains: 'emea' }, stage: 'needs_analysis', title: { $contains: 'x' }, 'account.tier': 'key_account',
    };
    const GROUPS: Array<(condition: Record<string, unknown>) => Record<string, unknown>> = [
      (condition) => ({ $or: [{}, condition] }),
      (condition) => ({ $or: [{ $and: [] }, condition] }),
      (condition) => ({ $not: { $or: [{}, condition] } }),
    ];
    const all = async (object: string) => names(object);
    /** The service of a caller from whom `hidden` is kept, by both field readers or by one. */
    const keeping = (hidden: string, by: 'both' | 'readable' | 'queryable') => {
      const some = async (object: string) => names(object).filter((n) => n !== hidden);
      return wired({ security: { ...openSecurity, getReadableFields: by === 'queryable' ? all : some, getQueryableFields: by === 'readable' ? all : some } });
    };
    const cases = Object.keys(WRITTEN).flatMap((field) => field.split('.').map((hidden) => [field, hidden] as const));

    it.each(cases)('%s, with %s kept from the caller, stays as sent on both kinds of host', async (field, hidden) => {
      for (const by of ['both', 'readable', 'queryable'] as const) {
        const analytics = await keeping(hidden, by);
        for (const grouped of GROUPS) {
          const filter = grouped({ [field]: WRITTEN[field] });
          for (const host of [{ readFieldLabel }, {}]) {
            const { fields, shown } = await ask(filter, EN, analytics, host);
            expect([by, fields, shown]).toEqual([by, undefined, filter]);
          }
        }
      }
    });

    it('a caller admitted to every field has each of them named', async () => {
      for (const [field, value] of Object.entries(WRITTEN)) {
        for (const grouped of GROUPS) expect((await ask(grouped({ [field]: value }))).fields).toMatchObject([{ name: field }]);
      }
    });
  });

  it('[#45369] a caller who may not read the field is refused the query, and told neither its label nor its options', async () => {
    const read = vi.fn(readFieldLabel);
    const narrow = { ...EN, userId: 'u_narrow' } as ExecutionContext;
    for (const filter of [
      { channels: { $contains: 'web' } }, { regions: { $contains: 'emea' } }, { priority: 'p_high' }, { note: 'vip' }, { 'account.segment': 'smb' },
    ]) {
      // [#45539] The second host reads no label.
      for (const host of [{ readFieldLabel: read }, {}]) {
        const refused = await ask(filter, narrow, service, host).then(() => undefined, (e: unknown) => e as Error & { code?: string; status?: number });
        expect([refused?.code, refused?.status]).toEqual(['PERMISSION_DENIED', 403]);
        expect(`${refused?.message} ${JSON.stringify(refused)}`).not.toMatch(/Channels|Website|Sales regions|Europe|Priority|High|Internal note|Segment|Small business/);
      }
    }
    expect(read).not.toHaveBeenCalled();
    // The object itself is readable: the same caller counts it by another field.
    expect((await ask({ stage: 'needs_analysis' }, narrow)).count).toBe(1);
  });

  it('[#45369] a value of a single-choice field that the filter also looks for as text is told by no label', async () => {
    const { shown, fields } = await ask({
      $or: [{ stage: { $in: ['prospecting', 'needs_analysis'] } }, { stage: { $contains: 'needs_analysis' } }],
    });
    expect(shown).toEqual({
      $or: [{ Stage: { $in: ['Prospecting', 'needs_analysis'] } }, { Stage: { $contains: 'needs_analysis' } }],
    });
    expect(fields).toEqual([{ name: 'stage', label: 'Stage', options: [option('prospecting', 'Prospecting')] }]);
  });

  it('a path to a related record reads by the options of that record\'s field; a nested condition stays as sent', async () => {
    const path = await ask({ 'account.tier': 'key_account' }, ZH);
    expect(path.shown).toEqual({ 'Account tier': '重点客户' });
    expect(path.count).toBe(1);
    const nested = await ask({ account: { tier: 'key_account' } });
    expect(nested.shown).toEqual({ Account: { tier: 'key_account' } });
    expect(nested.fields).toEqual([{ name: 'account', label: 'Account' }]);
  });

  it('names no option of a field the caller is not told the label of (ADR-0149 D2)', async () => {
    const read = vi.spyOn(service, 'queryDataset');
    const asked = () => read.mock.calls.map(([, , , options]) => options?.filterOptionLabels?.fields);
    // A dimension labels `stage`, another `regions`, and this caller is not admitted to them.
    const withheld = Object.create(service, {
      admitDatasetCatalogEntry: {
        value: async (...args: Parameters<AnalyticsService['admitDatasetCatalogEntry']>) => {
          const admission = await service.admitDatasetCatalogEntry(...args);
          return admission.admitted ? { ...admission, dimensions: new Set([...admission.dimensions].filter((n) => n !== 'stage' && n !== 'regions')), withheld: true } : admission;
        },
      },
    }) as AnalyticsService;
    const out = await ask({ stage: 'needs_analysis' }, EN, withheld);
    expect(out.shown).toEqual({ stage: 'needs_analysis' });
    expect(JSON.stringify(out.out)).not.toContain('Needs Analysis');
    // The withheld one was not asked about.
    expect(asked()).toEqual([[]]);
    // [#45369] The same for a field that stores several values.
    const several = await ask({ regions: { $contains: 'emea' } }, EN, withheld);
    expect([several.fields, several.shown]).toEqual([undefined, { regions: { $contains: 'emea' } }]);
    expect(JSON.stringify(several.out)).not.toMatch(/Europe|Sales regions/);
    expect(asked()[1]).toEqual([]);
    await ask({ stage: 'needs_analysis' });
    expect(asked()[2]).toEqual(['stage']);
    read.mockRestore();
  });

  it('a fault in reading the labels leaves the slot unset, and the answer stands without them', async () => {
    const warn = vi.fn();
    const request: FilterOptionLabelRequest = { fields: ['stage'], locale: 'en' };
    await answerFilterOptionLabels(request, DEAL, () => DEAL, {
      getObjectFields: () => { throw new Error('registry down'); },
    } as never, async () => true, { warn });
    expect([request.labels, request.multiValue]).toEqual([undefined, undefined]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('registry down'));

    const unanswered = Object.create(service, {
      queryDataset: {
        value: (...[dataset, selection, context, options]: Parameters<AnalyticsService['queryDataset']>) =>
          service.queryDataset(dataset, selection, context, { ...options, filterOptionLabels: undefined }),
      },
    }) as AnalyticsService;
    const { shown, fields, count } = await ask({ stage: 'needs_analysis' }, EN, unanswered);
    expect([shown, fields, count]).toEqual([{ Stage: 'needs_analysis' }, [{ name: 'stage', label: 'Stage' }], 1]);
  });
});

/**
 * [#42678] Two callers with different totals, and one caller over two periods,
 * used to be cited by one identical line. Over a real engine, so the totals the
 * lines stand for differ because the row restriction and the window did it.
 * What is pinned is which facts the line carries and for whom, never the words.
 */
describe('[#42678] query_dataset — the row restriction and the date window behind the figure, in sourceLine and provenance', () => {
  const ORDER = 'os_sl_order';
  const ACCOUNT = 'os_sl_account';
  const LEDGER = 'os_sl_ledger';
  const FIELDS = {
    [ORDER]: {
      owner: { name: 'owner', type: 'text' },
      account: { name: 'account', type: 'lookup', reference: ACCOUNT },
      amount: { name: 'amount', type: 'number' },
      closed_on: { name: 'closed_on', type: 'date' },
    },
    [ACCOUNT]: { region: { name: 'region', type: 'text' } },
    [LEDGER]: { owner: { name: 'owner', type: 'text' }, amount: { name: 'amount', type: 'number' } },
  };
  const ORDERS = {
    name: 'sl_orders',
    label: 'Orders',
    object: ORDER,
    include: ['account'],
    dimensions: [
      { name: 'closed_on', label: 'Close date', field: 'closed_on', type: 'date' },
      { name: 'region', label: 'Region', field: 'account.region', type: 'string' },
    ],
    measures: [
      { name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' },
      { name: 'emea_total', label: 'EMEA total', aggregate: 'sum', field: 'amount', filter: { owner: 'u_rep' } },
    ],
  };
  const REP = { userId: 'u_rep', tenantId: 'org_a' } as ExecutionContext;
  /** Restricted on the related object alone. */
  const PARTNER = { userId: 'u_partner', tenantId: 'org_a' } as ExecutionContext;
  const names = (object: string) => ['id', ...Object.keys(FIELDS[object as keyof typeof FIELDS] ?? {})];
  const rowSecurity = {
    getReadFilter: async (object: string, ctx?: ExecutionContext) => {
      if (object === ORDER && ctx?.userId === 'u_rep') return { owner: 'u_rep' };
      if (object === ACCOUNT && ctx?.userId === 'u_partner') return { region: 'emea' };
      return undefined;
    },
    canReadObject: () => true,
    getReadableFields: async (object: string) => names(object),
    getQueryableFields: async (object: string) => names(object),
  };
  let engine: ObjectQL;
  let service: AnalyticsService;

  beforeAll(async () => {
    engine = new ObjectQL({ logger: tgQuiet } as never);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never) as never, true);
    await engine.init();
    for (const [name, fields] of Object.entries(FIELDS)) {
      engine.registry.registerObject({ name, label: name, fields } as never, '@objectstack/service-analytics');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    await engine.insert(ACCOUNT, { id: 'a1', region: 'emea' } as never);
    await engine.insert(ACCOUNT, { id: 'a2', region: 'apac' } as never);
    for (const row of [
      { id: 'o1', owner: 'u_rep', account: 'a1', amount: 65, closed_on: '2026-07-10' },
      { id: 'o2', owner: 'u_other', account: 'a2', amount: 35, closed_on: '2026-08-10' },
      { id: 'o3', owner: 'u_other', account: 'a1', amount: 900, closed_on: '2026-11-10' },
    ]) await engine.insert(ORDER, row as never);
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => (name === 'data' ? engine : name === 'security' ? rowSecurity : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: tgQuiet,
    } as never);
    service = registered.analytics as AnalyticsService;
  });
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const ask = async (selection: Record<string, unknown>, ctx: ExecutionContext = ADMIN, analytics: unknown = service) => {
    const out = await createDatasetTools({ analytics, loadDatasets: async () => [ORDERS] }).queryDataset(
      { datasetName: ORDERS.name, selection: { measures: ['total'], ...selection } },
      ctx,
    );
    expect(QueryDatasetOutputSchema.safeParse(out).success).toBe(true);
    return { total: Number(out.rows[0]?.total), line: out.sourceLine!, provenance: out.provenance };
  };
  /** What a restricted caller's line adds, in `ctx`'s language: read off the producer, so no wording is pinned. */
  const caveat = (ctx: ExecutionContext) => {
    const provenance = { kind: 'dataset' as const, dataset: { name: 'd', label: 'D' }, measures: [{ name: 'm', label: 'M' }], dimensions: [] };
    const bare = composeDatasetSourceLine(provenance, [ctx.locale]);
    const line = composeDatasetSourceLine({ ...provenance, scope: 'visible_to_you' }, [ctx.locale]);
    expect(composeDatasetSourceLine({ ...provenance, scope: 'all_records' }, [ctx.locale])).toBe(bare);
    expect(line.startsWith(bare) && line.length > bare.length).toBe(true);
    return line.slice(bare.length);
  };
  const occurrences = (line: string, word: string) => line.split(word).length - 1;

  it('two callers whose totals differ are cited by two lines, and only the restricted one is told so', async () => {
    const all = await ask({});
    const own = await ask({}, REP);
    expect([all.total, own.total]).toEqual([1000, 65]);
    expect(all.line).not.toContain(caveat(ADMIN));
    expect(own.line).toBe(all.line + caveat(REP));
  });

  it('says it in every language', async () => {
    const caveats = await Promise.all(FOUR_LOCALES.map(async (locale) => {
      const ctx = { ...REP, locale: locale.locale } as ExecutionContext;
      expect((await ask({}, ctx)).line.endsWith(caveat(ctx))).toBe(true);
      return caveat(ctx);
    }));
    expect(new Set(caveats).size).toBe(FOUR_LOCALES.length);
  });

  /**
   * [#47771] A manager reads their own orders and those of the people they
   * approve for, and asks for their own: unfiltered, the figure is everybody's
   * they can see, and the line says it can be; with the caller in the filter,
   * on the field that holds the person, it is theirs.
   */
  it('a manager who sees other people\'s records gets their own figure only with {current_user_id} in the filter', async () => {
    const MANAGER = { userId: 'u_mgr', tenantId: 'org_a' } as ExecutionContext;
    const team = vi.spyOn(rowSecurity, 'getReadFilter').mockImplementation(async (object, ctx) =>
      (object === ORDER && ctx?.userId === 'u_mgr' ? { owner: { $in: ['u_mgr', 'u_rep'] } } : undefined) as never);
    try {
      const visible = await ask({}, MANAGER);
      expect([visible.total, visible.provenance.scope]).toEqual([65, 'visible_to_you']);
      expect(visible.line).toContain('other people\'s');
      // u_mgr owns no order: nothing is theirs, and 65 is somebody else's.
      const mine = await ask({ runtimeFilter: { owner: '{current_user_id}' } }, MANAGER);
      expect(mine.total).toBe(0);
      expect((await ask({ runtimeFilter: { owner: '{current_user_id}' } }, REP)).total).toBe(65);
    } finally {
      team.mockRestore();
    }
  });

  it('a restriction on a related object counts when the selection reads that object, and not when it is only declared', async () => {
    // `include: ['account']` declares the join; this selection never uses it.
    const unused = await ask({}, PARTNER);
    expect(unused).toEqual(await ask({}));
    // Grouped by it, or filtered through it: the restriction applies.
    expect((await ask({ dimensions: ['region'] }, PARTNER)).line.endsWith(caveat(PARTNER))).toBe(true);
    const nested = { runtimeFilter: { account: { region: { $in: ['emea', 'apac'] } } } };
    // (The related read is the engine's, under its own security middleware,
    // which this harness does not mount: what is pinned here is the line.)
    expect((await ask(nested, PARTNER)).line).toBe((await ask(nested)).line + caveat(PARTNER));
  });

  it('is stated when any of an answer\'s queries was restricted, and when the service cannot say', async () => {
    // A measure with its own filter takes a query of its own.
    expect((await ask({ measures: ['total', 'emea_total'] }, REP)).line.endsWith(caveat(REP))).toBe(true);
    expect((await ask({ measures: ['total', 'emea_total'] })).line).not.toContain(caveat(ADMIN));
    const silent = Object.create(service, {
      queryDataset: { value: (...args: Parameters<AnalyticsService['queryDataset']>) => service.queryDataset(args[0], args[1], args[2]) },
    });
    expect((await ask({}, ADMIN, silent)).line.endsWith(caveat(ADMIN))).toBe(true);
  });

  it('an object the engine narrows by a middleware of its own is stated, though no read scope names it', async () => {
    const gated = { name: 'sl_ledger', label: 'Ledger', object: LEDGER, dimensions: [], measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' }] };
    await engine.insert(LEDGER, { id: 'l1', owner: 'u_partner', amount: 7 } as never);
    await engine.insert(LEDGER, { id: 'l2', owner: 'u_other', amount: 40 } as never);
    const askLedger = async (ctx: ExecutionContext) => {
      const out = await createDatasetTools({ analytics: service, loadDatasets: async () => [gated] }).queryDataset({ datasetName: gated.name, selection: { measures: ['total'] } }, ctx);
      return { total: Number(out.rows[0]?.total), line: out.sourceLine! };
    };
    // No middleware, no read scope: nobody is told of a restriction.
    const open = await askLedger(PARTNER);
    expect(open.total).toBe(47);
    expect(open.line).not.toContain(caveat(PARTNER));
    // The shape of the audit log's gate: a middleware registered for the object, narrowing one caller.
    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (op.context?.userId === 'u_partner' && op.ast) op.ast.where = op.ast.where ? { $and: [op.ast.where, { owner: 'u_partner' }] } : { owner: 'u_partner' };
      await next();
    }, { object: LEDGER });
    const own = await askLedger(PARTNER);
    const all = await askLedger(ADMIN);
    expect([all.total, own.total]).toEqual([47, 7]);
    expect(own.line).toBe(open.line + caveat(PARTNER));
    // Which caller the gate narrowed is the gate's own answer, so the line states it for both.
    expect(all.line).toBe(own.line);
  });

  it('two windows are two sources: the date dimension by its label, the bounds as sent', async () => {
    const window = (dateRange: unknown) => ask({ timeDimensions: [{ dimension: 'closed_on', dateRange }] });
    const q3 = await window(['2026-07-01', '2026-09-30']);
    const q4 = await window(['2026-10-01', '2026-12-31']);
    expect([q3.total, q4.total]).toEqual([100, 900]);
    for (const part of ['Close date', '2026-07-01', '2026-09-30']) expect(q3.line).toContain(part);
    expect(q4.line).not.toBe(q3.line);
    expect(q3.line.startsWith((await ask({})).line)).toBe(true);
    // A preset name and date tokens stay the caller's own.
    expect((await window('last_quarter')).line).toContain('last_quarter');
    expect((await window(['{current_year_start}', '{today}'])).line).toMatch(/\{current_year_start\}.*\{today\}/);
  });

  it('a date that only bounds the figure is not called a grouping; a grouped one still is', async () => {
    const dateRange = ['2026-07-01', '2026-09-30'];
    // `dateGranularity` sizes the bucket of a grouped date; it groups nothing by itself.
    for (const bounded of [{}, { dateGranularity: 'month' }]) {
      const only = await ask({ ...bounded, timeDimensions: [{ dimension: 'closed_on', dateRange }] });
      expect(occurrences(only.line, 'Close date'), JSON.stringify(bounded)).toBe(1);
    }
    for (const grouped of [
      { timeDimensions: [{ dimension: 'closed_on', granularity: 'month', dateRange }] },
      { dimensions: ['closed_on'], timeDimensions: [{ dimension: 'closed_on', dateRange }] },
      { dimensions: ['closed_on'], dateGranularity: 'month', timeDimensions: [{ dimension: 'closed_on', dateRange }] },
    ]) expect(occurrences((await ask(grouped)).line, 'Close date'), JSON.stringify(grouped)).toBe(2);
  });

  // The chat draws `provenance`; an MCP client's model reads `sourceLine`. Both
  // state the scope and the windows, so for each answer they are compared.
  describe('provenance states what the line states', () => {
    const Q3 = ['2026-07-01', '2026-09-30'];
    const closedOn = (dateRange: unknown) => ({ name: 'closed_on', label: 'Close date', dateRange });

    it('scope: the restricted caller, the caller answered unrestricted, and a service that cannot say', async () => {
      const silent = Object.create(service, {
        queryDataset: { value: (...args: Parameters<AnalyticsService['queryDataset']>) => service.queryDataset(args[0], args[1], args[2]) },
      });
      for (const [ctx, analytics, scope] of [
        [REP, service, 'visible_to_you'],
        [ADMIN, service, 'all_records'],
        [ADMIN, silent, 'visible_to_you'],
      ] as const) {
        const { provenance, line } = await ask({}, ctx, analytics);
        expect(provenance.scope).toBe(scope);
        expect(line.endsWith(caveat(ctx))).toBe(scope === 'visible_to_you');
      }
    });

    it('dateRanges: one window, two, a preset, tokens, and none, each as sent', async () => {
      for (const sent of [[Q3], [Q3, ['2026-08-01', '2026-08-31']], ['last_quarter'], [['{current_year_start}', '{today}']]]) {
        const { provenance, line } = await ask({ timeDimensions: sent.map((dateRange) => ({ dimension: 'closed_on', dateRange })) });
        expect(provenance.dateRanges).toEqual(sent.map(closedOn));
        // A dimension that only carries a window groups nothing.
        expect(provenance.dimensions).toEqual([]);
        expect(occurrences(line, 'Close date')).toBe(sent.length);
        for (const bound of sent.flat()) expect(line).toContain(bound);
      }
      for (const selection of [{}, { timeDimensions: [{ dimension: 'closed_on', granularity: 'month' }] }]) {
        expect(Object.keys((await ask(selection)).provenance)).not.toContain('dateRanges');
      }
    });

    it('a dimension that groups the figures and bounds them is in both lists', async () => {
      for (const grouped of [
        { timeDimensions: [{ dimension: 'closed_on', granularity: 'month', dateRange: Q3 }] },
        { dimensions: ['closed_on'], timeDimensions: [{ dimension: 'closed_on', dateRange: Q3 }] },
        { dimensions: ['closed_on'], dateGranularity: 'month', timeDimensions: [{ dimension: 'closed_on', dateRange: Q3 }] },
      ]) {
        const { provenance } = await ask(grouped);
        expect(provenance.dimensions, JSON.stringify(grouped)).toEqual([{ name: 'closed_on', label: 'Close date' }]);
        expect(provenance.dateRanges, JSON.stringify(grouped)).toEqual([closedOn(Q3)]);
      }
    });

    it('the block names no rule and counts nothing for a restricted caller', async () => {
      const { provenance } = await ask({ timeDimensions: [{ dimension: 'closed_on', dateRange: Q3 }] }, REP);
      expect(Object.keys(provenance).sort()).toEqual(['dataset', 'dateRanges', 'dimensions', 'kind', 'measures', 'scope']);
      expect(JSON.stringify(provenance)).not.toContain('owner');
    });
  });

  it('a filter too long for the line is cut, and the window and the restriction are not', async () => {
    const line = (await ask({
      timeDimensions: [{ dimension: 'closed_on', dateRange: ['2026-07-01', '2026-09-30'] }],
      runtimeFilter: { owner: { $in: ['u_rep', ...Array.from({ length: 80 }, (_, i) => `user_${i}`)] } },
    }, REP)).line;
    expect(Array.from(line)).toHaveLength(280);
    expect(line).toContain('2026-09-30');
    expect(line.endsWith(`…${caveat(REP)}`)).toBe(true);
  });
});

/**
 * [ADR-0149 D3, the grouping note of 2026-12-03] A question about a measure
 * candidate is owed only when the candidate's dataset can give the grouping
 * the question asks for. The executor sees words, not which of them is the
 * grouping, so the note states the half it can read off the answer (what the
 * datasets of the measures offered can be grouped by) and leaves the
 * condition to the client. Nothing else about the answer moves.
 */
describe('[ADR-0149 D3 grouping note] list_datasets nextStep — a measure candidate whose dataset cannot give the asked grouping', () => {
  const ORDER_BOOK = {
    name: 'order_book',
    label: { en: 'Order book', 'zh-CN': '订单簿' },
    object: 'sales_order',
    dimensions: [{ name: 'industry', label: { en: 'Industry', 'zh-CN': '行业' }, field: 'industry', type: 'string' }],
    measures: [
      { name: 'booked_amount', label: 'Booked amount', aggregate: 'sum', field: 'amount', synonyms: ['bookings'] },
      { name: 'order_count', label: 'Order count', aggregate: 'count', synonyms: ['number of orders'] },
    ],
  };
  /** No dimension at all, over an object u_me may not read. */
  const TOTALS = {
    name: 'totals',
    label: 'Totals',
    object: 'crm_locked',
    dimensions: [],
    measures: [{ name: 'booked_total', label: 'Booked total', aggregate: 'sum', field: 'amount' }],
  };
  /** One dimension over `margin`, which u_me may not read, beside one u_me reads. */
  const MARGINS = {
    name: 'margins',
    label: 'Margins',
    object: 'crm_opp',
    dimensions: [
      { name: 'stage', label: 'Stage', field: 'stage', type: 'string' },
      { name: 'margin_band', label: 'Margin band', field: 'margin', type: 'string' },
    ],
    measures: [{ name: 'booked_revenue', label: 'Booked revenue', aggregate: 'sum', field: 'amount' }],
  };
  /** The sentence's opening up to the dimensions it lists, by the locale the context names. */
  const GROUPED_ONLY_BY: Record<string, string> = {
    en: 'these readings can be grouped only by ',
    'zh-CN': '这些候选指标只能按以下维度分组：',
    'zh-TW': '這些候選指標只能按以下維度分組：',
    'ja-JP': 'これらの候補は次のディメンションでしかグループ分けできません：',
  };
  /** What it orders when the question's grouping is not among them: no question, the labelled fallback, the reading mentioned. */
  const NOT_ASKED: Record<string, readonly string[]> = {
    en: ['do not ask about the word', 'query_records', 'no governed metric was used', 'a declared metric that cannot be split that way; do not compute it'],
    'zh-CN': ['不要就这个词反问', 'query_records', '非指标口径', '不能按该口径拆分；不要计算它'],
    'zh-TW': ['不要就這個詞反問', 'query_records', '非指標口徑', '不能按該口徑拆分；不要計算它'],
    'ja-JP': ['その語については確認しないでください', 'query_records', '管理された指標を使っていないこと', '計算はしないでください'],
  };
  /** The re-send sentence before it and the question after it, by a fragment of each. */
  const RESEND: Record<string, string> = { en: 'call list_datasets once more', 'zh-CN': '再调用一次 list_datasets', 'zh-TW': '再呼叫一次 list_datasets', 'ja-JP': 'もう一度だけ list_datasets を呼び出してください' };
  const QUESTION: Record<string, string> = { en: 'ask the user which one they mean', 'zh-CN': '先问用户指的是哪一个', 'zh-TW': '先問使用者指的是哪一個', 'ja-JP': 'どれを指しているかユーザーに確認し' };
  const loc = (ctx: ExecutionContext) => String(ctx.locale ?? 'en');

  async function ask(terms: string[], ctx: ExecutionContext = ADMIN, datasets: unknown[] = [ORDER_BOOK]) {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: async () => datasets as never }).listDatasets({ terms }, ctx);
    expectNextStepInvariants(out, terms);
    return out;
  }
  /** The grouping sentence of a note: from its opening to the hand-over that ends it. */
  const sentenceOf = (note: string, locale: string): string => {
    const from = note.indexOf(GROUPED_ONLY_BY[locale]);
    expect(from, `${locale} ⇒ the grouping sentence`).toBeGreaterThan(-1);
    return note.slice(from, note.indexOf(QUESTION[locale], from));
  };

  it('names what the reading\'s dataset can be grouped by, between the re-send sentence and the question, in four languages', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['booked', 'product category'], ctx);
      const note = out.nextStep!.note;
      const sentence = sentenceOf(note, loc(ctx));
      // The dimension by its label as the answer lists it, and its dataset's label.
      const listed = out.datasets[0];
      expect(sentence, loc(ctx)).toContain(listed.dimensions[0].label);
      expect(sentence, loc(ctx)).toContain(listed.label);
      for (const part of NOT_ASKED[loc(ctx)]) expect(sentence, `${loc(ctx)} ⇒ ${part}`).toContain(part);
      // Order: re-send, grouping, question. The question is still written: the condition is the client's.
      const at = note.indexOf(GROUPED_ONLY_BY[loc(ctx)]);
      expect(note.indexOf(RESEND[loc(ctx)]), loc(ctx)).toBeGreaterThan(-1);
      expect(note.indexOf(RESEND[loc(ctx)]), loc(ctx)).toBeLessThan(at);
      expect(note.indexOf(QUESTION[loc(ctx)]), loc(ctx)).toBeGreaterThan(at);
    }
    const en = (await ask(['booked', 'product category'])).nextStep!.note;
    expect(en).toContain('these readings can be grouped only by Industry (dataset: Order book). If it asks for a breakdown or a ranking and that dataset does not carry everything it is to be split or ranked by, no reading can give it');
    expect(en).toContain('Otherwise: For a word that is the user\'s own, ask the user which one they mean');
  });

  it('selects nothing: decision, terms, matches and candidates are what they were', async () => {
    const out = await ask(['booked', 'product category']);
    expect(out.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['booked'] });
    expect(out.candidates).toEqual([{ term: 'booked', dataset: 'order_book', member: 'measures.booked_amount' }]);
    expect(out.datasets.flatMap((d) => d.matches ?? [])).toEqual([]);
    // The unknown word beside it keeps its own labelled fallback sentence.
    expect(out.nextStep!.note).toContain('"product category" equals no measure and has no possible reading.');
    // A lone measure word gets the same sentence: whether the question groups by anything is the client's to judge.
    const alone = await ask(['booking total']);
    expect(alone.nextStep).toMatchObject({ decision: 'candidates_only', terms: ['booking total'] });
    expect(alone.candidates).toEqual([{ term: 'booking total', dataset: 'order_book', member: 'measures.booked_amount' }]);
    expect(sentenceOf(alone.nextStep!.note, 'en')).toContain('Industry (dataset: Order book)');
  });

  it('a word left out beside a matched measure gets the sentence before its ask-first question', async () => {
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['number of orders', 'booked'], ctx);
      expect(out.nextStep, loc(ctx)).toMatchObject({ decision: 'one_measure', terms: ['number of orders'] });
      const note = out.nextStep!.note;
      const at = note.indexOf(GROUPED_ONLY_BY[loc(ctx)]);
      expect(at, loc(ctx)).toBeGreaterThan(note.indexOf(RESEND[loc(ctx)]));
      expect(note.indexOf(ASK_FIRST[loc(ctx)]), loc(ctx)).toBeGreaterThan(at);
    }
  });

  it('reads the datasets of the measures offered, in listing order, and says when one has no dimension', async () => {
    const out = await ask(['booked'], ADMIN, [ORDER_BOOK, TOTALS, MARGINS]);
    expect(out.candidates!.map((c) => `${c.dataset}.${c.member}`)).toEqual([
      'order_book.measures.booked_amount', 'totals.measures.booked_total', 'margins.measures.booked_revenue',
    ]);
    expect(sentenceOf(out.nextStep!.note, 'en')).toContain(
      'grouped only by Industry (dataset: Order book); nothing (dataset: Totals); Stage, Margin band (dataset: Margins).',
    );
    // A dataset that offers the word only a dimension is a possible grouping, not a reading of the number.
    const stageOnly = { ...MARGINS, measures: [{ name: 'won', label: 'Won', aggregate: 'count' }], dimensions: [{ name: 'booked_stage', label: 'Booked stage', field: 'stage', type: 'string' }] };
    const two = await ask(['booked'], ADMIN, [ORDER_BOOK, stageOnly]);
    expect(two.candidates!.map((c) => `${c.dataset}.${c.member}`)).toEqual(['order_book.measures.booked_amount', 'margins.dimensions.booked_stage']);
    const sentence = sentenceOf(two.nextStep!.note, 'en');
    expect(sentence).toContain('Industry (dataset: Order book)');
    expect(sentence).not.toContain('Margins');
  });

  it('holds the condition to the whole grouping: everything the question groups by, within one dataset', async () => {
    // The note reads a question that groups by several things whole. One dataset listed: it must carry all of it.
    const WHOLE_ONE: Record<string, string> = {
      en: 'and that dataset does not carry everything it is to be split or ranked by',
      'zh-CN': '而该数据集的维度不能涵盖问题要求的全部分组口径',
      'zh-TW': '而該資料集的維度不能涵蓋問題要求的全部分組口徑',
      'ja-JP': 'このデータセットのディメンションが求められた切り口のすべてを含んでいない場合',
    };
    // Several listed: two things each carried by a different dataset are carried by no one of them.
    const WHOLE_SEVERAL: Record<string, string> = {
      en: 'and no one of those datasets carries everything it is to be split or ranked by',
      'zh-CN': '而没有任何一个数据集的维度能涵盖问题要求的全部分组口径',
      'zh-TW': '而沒有任何一個資料集的維度能涵蓋問題要求的全部分組口徑',
      'ja-JP': '求められた切り口のすべてを含むデータセットが一つもない場合',
    };
    for (const ctx of FOUR_LOCALES) {
      const one = sentenceOf((await ask(['booked'], ctx)).nextStep!.note, loc(ctx));
      expect(one, loc(ctx)).toContain(WHOLE_ONE[loc(ctx)]);
      expect(one, loc(ctx)).not.toContain(WHOLE_SEVERAL[loc(ctx)]);
      const several = sentenceOf((await ask(['booked'], ctx, [ORDER_BOOK, TOTALS, MARGINS])).nextStep!.note, loc(ctx));
      expect(several, loc(ctx)).toContain(WHOLE_SEVERAL[loc(ctx)]);
      expect(several, loc(ctx)).not.toContain(WHOLE_ONE[loc(ctx)]);
    }
  });

  it('a date dimension is named as one, with the calendar grains it can be grouped by, in four languages', async () => {
    /** The date dimension as the sentence names it, after the plain one and before its dataset, labels as served. */
    const DATE_DIMENSION: Record<string, (plain: string, dataset: string) => string> = {
      en: (plain, dataset) => `${plain}, Ordered on (a date: by day, week, month, quarter or year) (dataset: ${dataset})`,
      'zh-CN': (plain, dataset) => `${plain}、Ordered on（日期，可按日、周、月、季度、年分组）（数据集：${dataset}）`,
      'zh-TW': (plain, dataset) => `${plain}、Ordered on（日期，可按日、週、月、季度、年分組）（資料集：${dataset}）`,
      'ja-JP': (plain, dataset) => `${plain}、Ordered on（日付：日・週・月・四半期・年でグループ分けできます）（データセット：${dataset}）`,
    };
    const dated = { ...ORDER_BOOK, dimensions: [...ORDER_BOOK.dimensions, { name: 'ordered_on', label: 'Ordered on', field: 'quarter', type: 'date' }] };
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['booked'], ctx, [dated]);
      expect(out.datasets[0].dimensions.map((d) => d.type), loc(ctx)).toEqual(['string', 'time']);
      expect(sentenceOf(out.nextStep!.note, loc(ctx)), loc(ctx)).toContain(DATE_DIMENSION[loc(ctx)](out.datasets[0].dimensions[0].label, out.datasets[0].label));
    }
  });

  it('with several measures offered, each is mentioned; with one, that one', async () => {
    const SEVERAL: Record<string, readonly string[]> = {
      en: ['mention each reading as a declared metric that cannot be split that way; do not compute any of them.'],
      'zh-CN': ['并提一句有这些已声明指标、但它们不能按该口径拆分；不要计算它们。'],
      'zh-TW': ['並提一句有這些已宣告指標、但它們不能按該口徑拆分；不要計算它們。'],
      'ja-JP': ['それぞれの候補はその切り口では分けられない定義済みの指標として触れ'],
    };
    for (const ctx of FOUR_LOCALES) {
      const out = await ask(['booked'], ctx, [ORDER_BOOK, MARGINS]);
      expect(out.candidates!.filter((c) => c.member.startsWith('measures.')), loc(ctx)).toHaveLength(2);
      for (const part of SEVERAL[loc(ctx)]) expect(sentenceOf(out.nextStep!.note, loc(ctx)), loc(ctx)).toContain(part);
    }
    const one = sentenceOf((await ask(['booked'])).nextStep!.note, 'en');
    expect(one).toContain('mention the reading as a declared metric that cannot be split that way; do not compute it.');
  });

  it('a partial answer carries no such sentence: a dimension missing from it may be one the caller can group by', async () => {
    const { service } = await bootWired();
    for (const ctx of FOUR_LOCALES) {
      for (const terms of [['booked', 'product category'], ['number of orders', 'booked']]) {
        const out = await service.datasetTools({
          loadDatasets: async () => ({ items: [ORDER_BOOK] as never, partial: true as const, warning: 'one source unavailable' }),
        }).listDatasets({ terms }, ctx);
        expectNextStepInvariants(out, terms);
        expect(out.partial, loc(ctx)).toBe(true);
        const note = out.nextStep!.note;
        expect(note, `${loc(ctx)} ${terms.join('+')}`).not.toContain(GROUPED_ONLY_BY[loc(ctx)]);
        // The word is asked about as before, after the re-send sentence.
        expect(note.indexOf(RESEND[loc(ctx)]), loc(ctx)).toBeGreaterThan(-1);
        expect(note, loc(ctx)).toContain(terms.length === 2 && terms[0] === 'booked' ? QUESTION[loc(ctx)] : ASK_FIRST[loc(ctx)]);
      }
    }
  });

  it('names no dataset and no dimension the caller was not admitted to (N5)', async () => {
    // u_me may not read `crm_locked` (Totals is not listed) nor `margin` (Margin band is withheld).
    const out = await ask(['booked'], { ...ME, locale: 'en' } as ExecutionContext, [ORDER_BOOK, TOTALS, MARGINS]);
    expect(out.datasets.map((d) => d.name)).toEqual(['order_book', 'margins']);
    const note = out.nextStep!.note;
    expect(sentenceOf(note, 'en')).toContain('grouped only by Industry (dataset: Order book); Stage (dataset: Margins).');
    for (const word of ['Totals', 'Booked total', 'Margin band', 'margin_band']) expect(note).not.toContain(word);
  });

  it('no question owed, no sentence: a match, several matches, a grouping candidate, an unknown word', async () => {
    for (const ctx of FOUR_LOCALES) {
      for (const terms of [['bookings'], ['number of orders', 'industry'], ['by industry'], ['product category'], ['bookings', 'product category']]) {
        const out = await ask(terms, ctx);
        expect(out.nextStep!.note, `${loc(ctx)} ${terms.join('+')}`).not.toContain(GROUPED_ONLY_BY[loc(ctx)]);
      }
    }
    const twoBooked = { ...ORDER_BOOK, name: 'order_book_2', measures: [{ name: 'booked', label: 'Booked', aggregate: 'sum', field: 'amount', synonyms: ['bookings'] }] };
    const several = await ask(['bookings'], ADMIN, [ORDER_BOOK, twoBooked]);
    expect(several.nextStep).toMatchObject({ decision: 'several_measures' });
    expect(several.nextStep!.note).not.toContain(GROUPED_ONLY_BY.en);
  });

  it('both doors\' texts carry the rule: list_datasets\' description states it before the grouping-candidate sentence', () => {
    const list = getDatasetToolDefinitions().find((d) => d.name === 'list_datasets')!;
    const at = list.description.indexOf('A word with a measure among its candidates is not asked about when the question breaks the number down or ranks it and no one of those candidates\' datasets carries all it is split or ranked by');
    expect(at).toBeGreaterThan(list.description.indexOf('Only the user\'s own word is asked about'));
    expect(list.description.indexOf('A word whose candidates are all dimensions is at most a possible grouping')).toBeGreaterThan(at);
  });
});

/**
 * [#48225, ruling record 8300029900] The decision a term gets when the quantity
 * word stands inside the phrase, or the declared word's 的 is left out.
 */
describe('[#48225] list_datasets nextStep on a phrase with its quantity word', () => {
  const MINE = {
    name: 'my_reimbursement',
    label: 'My Reimbursement',
    object: 'crm_opp',
    dimensions: [{ name: 'stage', label: 'Stage', field: 'stage', type: 'string' }],
    measures: [{ name: 'owed_to_me', label: 'Amount Owed to Me', aggregate: 'sum', field: 'amount', synonyms: ['欠我的报销款', '没拿到的报销款'] }],
  };
  const COMPANY = {
    name: 'reimbursement',
    label: 'Reimbursement',
    object: 'crm_opportunity',
    dimensions: [],
    measures: [
      { name: 'owed_to_employees', label: 'Amount Owed to Employees', aggregate: 'sum', field: 'amount', synonyms: ['欠员工的报销款'] },
      { name: 'paid_back', label: 'Amount Paid Back', aggregate: 'sum', field: 'amount', synonyms: ['付给员工的报销款'] },
    ],
  };
  async function ask(term: string, datasets: unknown[] = [MINE, COMPANY]) {
    const { service } = await bootWired();
    const out = await service.datasetTools({ loadDatasets: async () => datasets }).listDatasets({ terms: [term] }, ADMIN);
    expectNextStepInvariants(out, [term]);
    return {
      decision: out.nextStep!.decision,
      measures: out.datasets.flatMap((d) => (d.matches ?? []).map((m) => m.member)),
      candidates: (out.candidates ?? []).map((c) => c.member),
      note: out.nextStep!.note,
    };
  }

  it.each([
    ['欠我多少报销款', 'owed_to_me', 'Amount Owed to Me'],
    ['欠员工多少报销款', 'owed_to_employees', 'Amount Owed to Employees'],
    ['欠员工报销款', 'owed_to_employees', 'Amount Owed to Employees'],
  ])('%s ⇒ one_measure, its own', async (term, measure, label) => {
    const got = await ask(term);
    expect(got).toMatchObject({ decision: 'one_measure', measures: [`measures.${measure}`], candidates: [] });
    expect(got.note).toContain(`"${term}" equals one measure: ${label}`);
  });

  it('the noun alone is still asked about, with or without its quantity word, and offered the same members', async () => {
    for (const term of ['报销款', '多少报销款']) {
      expect(await ask(term), term).toMatchObject({
        decision: 'candidates_only',
        measures: [],
        candidates: ['measures.owed_to_me', 'measures.owed_to_employees', 'measures.paid_back'],
      });
    }
  });

  it.each([
    ['付了多少报销款', 'no_measure', []],
    ['还欠我多少报销款', 'candidates_only', ['measures.owed_to_me']],
    ['没到手的报销款', 'no_measure', []],
    ['欠我几笔报销款', 'no_measure', []],
  ])('%s has no match: %s', async (term, decision, candidates) => {
    expect(await ask(term)).toMatchObject({ decision, measures: [], candidates });
  });

  it('two measures equal only once the words are off ⇒ several_measures, asked about', async () => {
    const other = { ...COMPANY, measures: [{ ...COMPANY.measures[1], synonyms: ['欠我报销款'] }] };
    const got = await ask('欠我多少报销款', [MINE, other]);
    expect(got).toMatchObject({ decision: 'several_measures', measures: ['measures.owed_to_me', 'measures.paid_back'], candidates: [] });
    expect(got.note).toContain('Ask the user which one they mean');
  });

  it('a word one dataset declares as written is that one alone, though another equals it without the words', async () => {
    const other = { ...COMPANY, measures: [{ ...COMPANY.measures[1], synonyms: ['欠我多少报销款'] }] };
    for (const datasets of [[MINE, other], [other, MINE]]) {
      expect(await ask('欠我多少报销款', datasets)).toMatchObject({ decision: 'one_measure', measures: ['measures.paid_back'] });
    }
  });

  /** 多少 asks for a number: a dimension reached only without it is no hit, and the term is read for candidates. */
  describe('a 多少 term that reaches only a dimension', () => {
    const customers = (...synonyms: string[]) => ({
      name: 'customer_metrics',
      label: 'Customer Metrics',
      object: 'crm_opp',
      dimensions: [{ name: 'customer', label: '客户', field: 'stage', type: 'string' }],
      measures: [{ name: 'customer_count', label: '客户数', aggregate: 'count', ...(synonyms.length > 0 ? { synonyms } : {}) }],
    });

    it.each([
      ['with the synonyms 有多少客户 and 客户数量', ['有多少客户', '客户数量']],
      ['without them', []],
    ])('多少客户 is asked about, offered the count first: %s', async (_, synonyms) => {
      const got = await ask('多少客户', [customers(...synonyms)]);
      expect(got).toMatchObject({
        decision: 'candidates_only',
        measures: [],
        candidates: ['measures.customer_count', 'dimensions.customer'],
      });
      expect(got.note).toContain('客户数 (dataset: Customer Metrics)');
      expect(got.note).not.toContain('equals a grouping');
    });

    it('的 alone asks for nothing: 开票的状态 is the dimension 开票状态', async () => {
      const billing = {
        name: 'billing', label: 'Billing', object: 'crm_opp',
        dimensions: [{ name: 'billing_status', label: '开票状态', field: 'stage', type: 'string' }],
        measures: [{ name: 'billed', label: '开票金额', aggregate: 'sum', field: 'amount' }],
      };
      const got = await ask('开票的状态', [billing]);
      expect(got).toMatchObject({ decision: 'no_measure', measures: ['dimensions.billing_status'], candidates: [] });
      expect(got.note).toContain('equals a grouping');
    });

    it('a measure reached in another dataset is the match, whichever is listed first', async () => {
      const other = { ...COMPANY, measures: [{ name: 'active', label: 'Active', aggregate: 'count', synonyms: ['客户'] }] };
      for (const datasets of [[customers(), other], [other, customers()]]) {
        const got = await ask('多少客户', datasets);
        expect(got.decision).toBe('one_measure');
        expect([...got.measures].sort()).toEqual(['dimensions.customer', 'measures.active']);
        expect(got.candidates).toEqual([]);
        expect(got.note).toContain('equals one measure: Active');
      }
    });

    it('with no measure near, the dimension is offered as a possible grouping, and the person is asked for the number', async () => {
      const got = await ask('多少客户', [{ ...customers(), measures: [{ name: 'revenue', label: 'Revenue', aggregate: 'sum', field: 'amount' }] }]);
      expect(got).toMatchObject({ decision: 'candidates_only', measures: [], candidates: ['dimensions.customer'] });
      expect(got.note).toContain('it may name a grouping: 客户 (dataset: Customer Metrics)');
      expect(got.note).toContain('A grouping alone is no answer: ask the user which number they mean.');
    });
  });
});
