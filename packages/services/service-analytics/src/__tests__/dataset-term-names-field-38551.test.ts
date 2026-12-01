// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D3, amendment note of 2026-12-01; ruling 7301332152] A term that
 * NAMES the field a filtered measure candidate aggregates is not asked about
 * for that measure: the measure is taken out of `candidates`, the field
 * answers the term under rule 4's labelled fallback, and the measure is
 * mentioned as a narrower declared metric.
 *
 * What is pinned, each answer read by its `decision`, `note` and `candidates`:
 * - the card's case: 「工时」 inside the translation-bundle label of the field a
 *   filtered measure 「计费工时」 sums, the field authored in English. The host's
 *   field-label read is what lets the label half run; without it the field's
 *   name alone is tested (the control: the same term is still asked about);
 * - a near-miss measure word with no such field (销售 near 销售额 over 金额) is
 *   still `candidates_only` with the ask note;
 * - a measure with NO `filter` over the named field is not taken out (the note
 *   marks it not covered): it stays a candidate and is asked about;
 * - dimension-only candidates are unchanged;
 * - what the take-out leaves: dimensions only ⇒ `candidates_only`, the field
 *   named and nothing asked; another measure ⇒ asked about, the field
 *   answering only when the question settles nothing;
 * - not covered: a term naming two different fields takes nothing out;
 * - the take-out runs before the per-term cap;
 * - a measure over a relationship path is never taken out, and its label is
 *   never read.
 */

import { describe, it, expect, vi } from 'vitest';
import { LIST_DATASETS_MAX_CANDIDATES_PER_TERM, ListDatasetsOutputSchema } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import { getDatasetToolDefinitions } from '../dataset-tools.js';

const ADMIN = { userId: 'u_admin', tenantId: 'org_a' } as ExecutionContext;
const ZH = { ...ADMIN, locale: 'zh-CN' } as ExecutionContext;

/** The fields as the objects declare them: every label authored in English. */
const OBJECTS: Record<string, { fields: Record<string, Record<string, unknown>> }> = {
  timesheet: {
    fields: {
      id: { type: 'text' },
      hours: { type: 'number', label: 'Hours' },
      approved_hours: { type: 'number', label: 'Approved hours' },
      overtime: { type: 'number', label: 'Overtime' },
      billable: { type: 'boolean', label: 'Billable' },
      work_type: { type: 'text', label: 'Work type' },
      project: { type: 'lookup', reference: 'project', label: 'Project' },
    },
  },
  project: { fields: { id: { type: 'text' }, hours: { type: 'number', label: 'Budget hours' } } },
  sales_order: {
    fields: { id: { type: 'text' }, amount: { type: 'number', label: 'Amount' }, region: { type: 'text', label: 'Region' }, won: { type: 'boolean' } },
  },
};

/** The translation bundle's zh-CN field labels, as a host resolves them for the answer's locale. */
const ZH_BUNDLE: Record<string, string> = {
  'timesheet.hours': '工时',
  'timesheet.approved_hours': '核定工时',
  'timesheet.overtime': '加班',
  'timesheet.work_type': '工时类型',
  'sales_order.amount': '金额',
};

const security = {
  getReadFilter: async () => undefined,
  canReadObject: () => true,
  getReadableFields: async (object: string) => Object.keys(OBJECTS[object]?.fields ?? {}),
  getQueryableFields: async (object: string) => Object.keys(OBJECTS[object]?.fields ?? {}),
};

async function bootWired() {
  const engine = {
    execute: async () => ({ rows: [] }),
    hasObjectMiddleware: () => false,
    getObject: (name: string) => OBJECTS[name],
    resolveEffectiveDatasource: () => undefined,
  };
  const registered: Record<string, unknown> = {};
  const ctx = {
    getService: (name: string) => (name === 'security' ? security : name === 'data' ? engine : registered[name]),
    registerService: (name: string, svc: unknown) => { registered[name] = svc; },
    replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  };
  await new AnalyticsServicePlugin({
    queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
  }).init(ctx as never);
  return registered.analytics as AnalyticsService;
}

/** A host's field-label read, as both hosts wire it: the authored label, and the bundle label for zh-CN. */
const readFieldLabel = vi.fn(async (object: string, field: string) => ({
  authored: OBJECTS[object]?.fields[field]?.label,
  translated: ZH_BUNDLE[`${object}.${field}`] ?? OBJECTS[object]?.fields[field]?.label,
}));

const BILLABLE = { name: 'billable_hours', label: '计费工时', aggregate: 'sum', field: 'hours', filter: { billable: true } };
const TIMESHEETS = (measures: unknown[], dimensions: unknown[] = []) => ({
  name: 'timesheets', label: '工时分析', object: 'timesheet', dimensions, measures,
});

type ListOut = Awaited<ReturnType<ReturnType<AnalyticsService['datasetTools']>['listDatasets']>>;

async function ask(
  datasets: unknown[],
  terms: string[],
  opts: { ctx?: ExecutionContext; labels?: boolean; logger?: { warn(m: string): void } } = {},
): Promise<ListOut> {
  const service = await bootWired();
  const out = await service.datasetTools({
    loadDatasets: async () => datasets,
    translationLocale: async () => 'zh-CN',
    ...(opts.labels === false ? {} : { readFieldLabel }),
    ...(opts.logger ? { logger: opts.logger } : {}),
  }).listDatasets({ terms }, opts.ctx ?? ZH);
  expect(ListDatasetsOutputSchema.safeParse(out).success).toBe(true);
  return out;
}

const termCandidates = (out: ListOut, term: string) =>
  (out.candidates ?? []).filter((c) => c.term === term).map((c) => `${c.dataset}.${c.member}`);

/** The zh-Hans copy this file reads: the ask-back, the field sentence, the possible-grouping tail. */
const ASK = '先问用户指的是哪一个';
const FIELD = '「工时」指的是字段 工时（对象 "timesheet"、字段 "hours"）：按这个字段回答，不要反问。';
const NARROWER = '计费工时（数据集：工时分析） 是基于该字段、口径更窄的已声明指标';
const GROUPING_TAIL = '可能的分组维度不需要追问';
const WHICH_NUMBER = '问用户想看哪个数字';
/** The note of 2026-11-24's conditional sentence, and the outright question it replaces beside a fallback. */
const ONLY_IF_NO_NUMBER = '只有当问题本身没有说要看哪个数字时，才改为问用户想看哪个数字。';
const GROUPING_ALONE = '只有分组维度还不能回答：问用户想看哪个数字。';

describe('[#38551] a term that names the field a filtered measure candidate aggregates', () => {
  it('the card\'s case: 工时 inside the bundle label of the field 计费工时 sums ⇒ no_measure, the field named, nothing asked', async () => {
    const out = await ask([TIMESHEETS([BILLABLE])], ['工时']);
    expect(out.nextStep!.decision).toBe('no_measure');
    expect(out.nextStep!.terms).toEqual(['工时']);
    // Taken out: the measure has no entry in candidates, and the key is absent.
    expect(out.candidates).toBeUndefined();
    // …while its dataset's entry lists it as before.
    expect(out.datasets[0].measures.map((m) => m.name)).toEqual(['billable_hours']);
    const note = out.nextStep!.note;
    expect(note).toContain(FIELD);
    expect(note).toContain(NARROWER);
    expect(note).toContain('非指标口径');
    expect(note).not.toContain(ASK);
    // The read the host answers: by object and field, the base object and the measure's field.
    expect(readFieldLabel).toHaveBeenCalledWith('timesheet', 'hours', ZH);
  });

  it('the host-omission control: without the field-label read the name alone is tested, so 工时 is still asked about', async () => {
    const out = await ask([TIMESHEETS([BILLABLE])], ['工时'], { labels: false });
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '工时')).toEqual(['timesheets.measures.billable_hours']);
    expect(out.nextStep!.note).toContain(ASK);
    expect(out.nextStep!.note).not.toContain('指的是字段');
    // The name half needs no host: "hours" is inside the field's name.
    const named = await ask([TIMESHEETS([{ ...BILLABLE, label: 'Billable hours' }])], ['hours'], { labels: false, ctx: ADMIN });
    expect(named.nextStep!.decision).toBe('no_measure');
    expect(named.candidates).toBeUndefined();
    expect(named.nextStep!.note).toContain('「hours」指的是字段 hours（对象 "timesheet"、字段 "hours"）');
  });

  it('a field-label read that throws tests the name alone, and says so in the log', async () => {
    const service = await bootWired();
    const warn = vi.fn();
    const out = await service.datasetTools({
      loadDatasets: async () => [TIMESHEETS([BILLABLE])],
      readFieldLabel: async () => { throw new Error('bundle down'); },
      logger: { warn },
    }).listDatasets({ terms: ['工时'] }, ZH);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '工时')).toEqual(['timesheets.measures.billable_hours']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('timesheet.hours'));
  });

  it('a near-miss measure word with no such field (销售 near 销售额 over 金额) is still candidates_only with the ask note', async () => {
    const sales = {
      name: 'sales', label: '销售分析', object: 'sales_order', dimensions: [],
      measures: [{ name: 'sales_amount', label: '销售额', aggregate: 'sum', field: 'amount', filter: { won: true } }],
    };
    const out = await ask([sales], ['销售']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '销售')).toEqual(['sales.measures.sales_amount']);
    expect(out.nextStep!.note).toContain(ASK);
    expect(out.nextStep!.note).not.toContain('指的是字段');
  });

  it('a measure with no filter over the named field is not taken out: it stays a candidate and is asked about', async () => {
    const total = { name: 'total_hours', label: '工时合计', aggregate: 'sum', field: 'hours' };
    const out = await ask([TIMESHEETS([total])], ['工时']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '工时')).toEqual(['timesheets.measures.total_hours']);
    expect(out.nextStep!.note).toContain(ASK);
    expect(out.nextStep!.note).not.toContain('指的是字段');
    // Beside a filtered one over the same field: only the filtered one is taken out.
    const both = await ask([TIMESHEETS([BILLABLE, total])], ['工时']);
    expect(both.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(both, '工时')).toEqual(['timesheets.measures.total_hours']);
    expect(both.nextStep!.note).toContain(ASK);
  });

  it('per candidate: "Billable hours" (filtered) is taken out and "Total hours" (unfiltered) over the same field stays and is asked about', async () => {
    const billable = { ...BILLABLE, label: 'Billable hours' };
    const total = { name: 'total_hours', label: 'Total hours', aggregate: 'sum', field: 'hours' };
    const out = await ask([TIMESHEETS([billable, total])], ['hours'], { ctx: ADMIN });
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(out.nextStep!.terms).toEqual(['hours']);
    expect(termCandidates(out, 'hours')).toEqual(['timesheets.measures.total_hours']);
    const note = out.nextStep!.note;
    expect(note).toContain('Total hours（数据集：工时分析）');
    expect(note).toContain(ASK);
    // The field answers only if the question about "Total hours" settles nothing.
    expect(note).toContain('如果用户的回答没能确定「hours」，就用对象查询工具按字段 工时（对象 "timesheet"、字段 "hours"）回答');
    expect(note).toContain('Billable hours（数据集：工时分析） 是基于该字段、口径更窄的已声明指标');
    // The control: alone, "Total hours" is today's single-candidate question, nothing about a field.
    const alone = await ask([TIMESHEETS([total])], ['hours'], { ctx: ADMIN });
    expect(alone.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(alone, 'hours')).toEqual(['timesheets.measures.total_hours']);
    expect(alone.nextStep!.note).toContain(ASK);
    expect(alone.nextStep!.note).not.toContain('按字段');
  });

  it('dimension-only candidates are unchanged: a possible grouping, never asked, the which-number question owed', async () => {
    const dims = [{ name: 'work_type', label: '工时类型', field: 'work_type', type: 'string' }];
    const withRead = await ask([TIMESHEETS([], dims)], ['工时']);
    const withoutRead = await ask([TIMESHEETS([], dims)], ['工时'], { labels: false });
    for (const out of [withRead, withoutRead]) {
      expect(out.nextStep!.decision).toBe('candidates_only');
      expect(termCandidates(out, '工时')).toEqual(['timesheets.dimensions.work_type']);
      expect(out.nextStep!.note).toContain(GROUPING_TAIL);
      expect(out.nextStep!.note).toContain(WHICH_NUMBER);
      expect(out.nextStep!.note).not.toContain(ASK);
    }
    expect(withRead.nextStep!.note).toBe(withoutRead.nextStep!.note);
  });

  it('dimensions left after the take-out ⇒ candidates_only, the field named, the dimensions a possible grouping, nothing asked', async () => {
    const dims = [{ name: 'work_type', label: '工时类型', field: 'work_type', type: 'string' }];
    const out = await ask([TIMESHEETS([BILLABLE], dims)], ['工时']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '工时')).toEqual(['timesheets.dimensions.work_type']);
    const note = out.nextStep!.note;
    expect(note).toContain(FIELD);
    expect(note).toContain(NARROWER);
    expect(note).toContain(GROUPING_TAIL);
    expect(note).not.toContain(ASK);
    // The field is the term's number: "which number" is not owed on its account.
    expect(note).not.toContain(WHICH_NUMBER);
  });

  it('another measure left after the take-out ⇒ asked about what is left, the field answering only if that settles nothing', async () => {
    const overtime = { name: 'overtime_hours', label: '加班工时', aggregate: 'sum', field: 'overtime', filter: { billable: true } };
    const out = await ask([TIMESHEETS([BILLABLE, overtime])], ['工时']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '工时')).toEqual(['timesheets.measures.overtime_hours']);
    const note = out.nextStep!.note;
    expect(note).toContain(ASK);
    expect(note).toContain('如果用户的回答没能确定「工时」，就用对象查询工具按字段 工时（对象 "timesheet"、字段 "hours"）回答');
    expect(note).not.toContain(FIELD);
  });

  it('not covered: a term naming two different fields through different candidates takes nothing out', async () => {
    const approved = { name: 'approved_billable', label: '核定计费工时', aggregate: 'sum', field: 'approved_hours', filter: { billable: true } };
    const out = await ask([TIMESHEETS([BILLABLE, approved])], ['工时']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '工时')).toEqual(['timesheets.measures.billable_hours', 'timesheets.measures.approved_billable']);
    expect(out.nextStep!.note).toContain(ASK);
    expect(out.nextStep!.note).not.toContain('指的是字段');
  });

  it('the take-out runs over the uncapped near set: the measures taken out spend no slot of the cap', async () => {
    const filtered = Array.from({ length: LIST_DATASETS_MAX_CANDIDATES_PER_TERM }, (_, i) => ({
      ...BILLABLE, name: `billable_${i}`, label: `计费工时${i}`, filter: { billable: true, id: `p${i}` },
    }));
    const overtime = { name: 'overtime_hours', label: '加班工时', aggregate: 'sum', field: 'overtime', filter: { billable: true } };
    const out = await ask([TIMESHEETS([...filtered, overtime])], ['工时']);
    // Cap first would have offered the five taken-out measures and cut this one.
    expect(termCandidates(out, '工时')).toEqual(['timesheets.measures.overtime_hours']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(out.nextStep!.note).toContain(ASK);
    for (let i = 0; i < LIST_DATASETS_MAX_CANDIDATES_PER_TERM; i++) expect(out.nextStep!.note).toContain(`计费工时${i}（数据集：工时分析）`);
  });

  it('a measure over a relationship path is never taken out, and no label is read for it', async () => {
    readFieldLabel.mockClear();
    const ds = {
      name: 'timesheets', label: '工时分析', object: 'timesheet', include: ['project'], dimensions: [],
      measures: [{ name: 'budget_hours', label: '预算工时', aggregate: 'sum', field: 'project.hours', filter: { billable: true } }],
    };
    const out = await ask([ds], ['工时']);
    expect(out.datasets.map((d) => d.name)).toEqual(['timesheets']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(termCandidates(out, '工时')).toEqual(['timesheets.measures.budget_hours']);
    expect(out.nextStep!.note).toContain(ASK);
    expect(readFieldLabel).not.toHaveBeenCalled();
  });

  it('beside a measure word, the field-named word is a left-out word with its field and its labelled fallback', async () => {
    const entries = { name: 'entries', label: 'Entries', aggregate: 'count', synonyms: ['记录数'] };
    const out = await ask([TIMESHEETS([entries, BILLABLE])], ['记录数', '工时']);
    expect(out.nextStep!.decision).toBe('one_measure');
    expect(out.nextStep!.terms).toEqual(['记录数']);
    expect(out.candidates).toBeUndefined();
    const note = out.nextStep!.note;
    expect(note).toContain('"entries"');
    expect(note).toContain(FIELD);
    expect(note).toContain('这些词改用对象查询工具');
    expect(note).not.toContain(ASK);
  });

  it('beside a grouping word the note of 2026-11-24 applies as written: the conditional which-number sentence, never the outright question', async () => {
    const dims = [{ name: 'work_type', label: '类型', field: 'work_type', type: 'string' }];
    const ds = [TIMESHEETS([BILLABLE], dims)];
    // A word that equals a dimension (the no_measure branch).
    const equal = await ask(ds, ['工时', '类型']);
    expect(equal.nextStep!.decision).toBe('no_measure');
    expect(equal.nextStep!.terms).toEqual(['工时', '类型']);
    expect(equal.candidates).toBeUndefined();
    expect(equal.nextStep!.note).toContain(FIELD);
    expect(equal.nextStep!.note).toContain(ONLY_IF_NO_NUMBER);
    expect(equal.nextStep!.note).not.toContain(GROUPING_ALONE);
    // A word whose candidates are all dimensions (the candidates_only branch).
    const near = await ask(ds, ['工时', '按类型']);
    expect(near.nextStep!.decision).toBe('candidates_only');
    expect(near.nextStep!.terms).toEqual(['按类型']);
    expect(termCandidates(near, '按类型')).toEqual(['timesheets.dimensions.work_type']);
    expect(termCandidates(near, '工时')).toEqual([]);
    expect(near.nextStep!.note).toContain(FIELD);
    expect(near.nextStep!.note).toContain(ONLY_IF_NO_NUMBER);
    expect(near.nextStep!.note).not.toContain(GROUPING_ALONE);
    // Beside an unknown word as well: the sentence once.
    const unknown = await ask(ds, ['工时', '库存周转', '类型']);
    expect(unknown.nextStep!.decision).toBe('no_measure');
    expect(unknown.nextStep!.note).toContain(FIELD);
    expect(unknown.nextStep!.note).toContain('「库存周转」没有匹配任何指标');
    expect(unknown.nextStep!.note.split(ONLY_IF_NO_NUMBER)).toHaveLength(2);
    expect(unknown.nextStep!.note).not.toContain(GROUPING_ALONE);
    // The control: beside an unknown word and no grouping, no which-number sentence of either kind (as before).
    const noGrouping = await ask(ds, ['工时', '库存周转']);
    expect(noGrouping.nextStep!.decision).toBe('no_measure');
    expect(noGrouping.nextStep!.note).not.toContain(WHICH_NUMBER);
  });

  it('the list_datasets description states the rule and the host-omission reading', () => {
    const [list] = getDatasetToolDefinitions();
    expect(list.description).toContain('A word that names the field a filtered candidate measure aggregates');
    expect(list.description).toContain('A host that reads no field labels tests the field name only.');
  });
});
