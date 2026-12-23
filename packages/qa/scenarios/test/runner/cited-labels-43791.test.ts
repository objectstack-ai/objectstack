// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43791: an answer cites an object, and an ask-back names a measure, by the
 * label the build under test gives it: its own, its plural, its Chinese
 * translation. Both ways, in every mode that asks questions, and the gallery's
 * transcript grades each answer as the run did.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ScenarioRunRecordSchema, type ScenarioRunRecord } from '../../src/export/record.js';
import { buildTranscript, mergeRecordings } from '../../src/export/transcript.js';
import { loadScenarioFile, readCapabilityAreas } from '../../src/loader.js';
import type { AppHarness, HttpAnswer } from '../../src/runner/app.js';
import type { AgentDriver } from '../../src/runner/driver.js';
import { citationLabels, namespacedScenario } from '../../src/runner/namespace.js';
import type { RunHalf } from '../../src/runner/orchestrate.js';
import { buildLabelsOf, gradeCardAnswer, gradeCardDatasetQuestion, gradeRun, type BuildLabels } from '../../src/score/index.js';
import { crmArtifact, runCrm, type FakeApp } from '../export/fixture.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCENARIOS_DIR = resolve(HERE, '../../../../../docs/qa/scenarios');
const original = loadScenarioFile(resolve(SCENARIOS_DIR, 'order_to_cash.json'), { areas: readCapabilityAreas(resolve(SCENARIOS_DIR, '../platform-checklist/areas')), library: 'open' }).card!;
const scenario = namespacedScenario(original);

const INVOICE = 'demoorder_invoice';
const object = (name: string, label: unknown, more: Record<string, unknown> = {}) => ({ name, label, fields: { name: { type: 'text', label: '名称' } }, ...more });
const zh = (objects: Record<string, unknown>, datasets: Record<string, unknown> = {}) => ({ name: 'zh', locale: 'zh-CN', objects, datasets });

/** Is a sum over the invoices, answered with `source`, cited on a build of these labels? */
const cited = (source: string, build?: BuildLabels, of = INVOICE) =>
  gradeRun({ figures: [{ label: 'total', value: 4_210, object: of }], objectLabels: citationLabels(original), ...(build ? { buildLabels: build } : {}) }, {}, { replyText: `应收合计 4,210。\n${source}`, toolCalls: [] }).cited;

describe('the labels a build gives', () => {
  it('reads the own label, the plural and the Chinese translation of each object and measure', () => {
    const measure = (name: string, label: string) => ({ name, label, aggregate: 'count' });
    const labels = buildLabelsOf({
      objects: [object(INVOICE, 'Tax invoice', { pluralLabel: 'Tax invoices' }), object('demoorder_account', { en: 'Client', 'zh-CN': '客户' }), { name: 'demoorder_unlabelled', fields: {} }],
      datasets: [{ name: 'billing', label: '开票', object: INVOICE, dimensions: [], measures: [measure('billed_amount', 'Billed'), measure('open_balance', '未收余额')] }],
      translations: [zh({ [INVOICE]: { label: '发票', pluralLabel: '发票列表' } }, { billing: { measures: { billed_amount: { label: '已开票金额' } } } })],
    });
    expect(labels).toEqual({
      objects: { [INVOICE]: ['Tax invoice', '发票', 'Tax invoices', '发票列表'], demoorder_account: ['Client', '客户'] },
      measures: { 'billing.billed_amount': ['Billed', '已开票金额'], 'billing.open_balance': ['未收余额'] },
    });
    expect(buildLabelsOf({})).toBeUndefined();
  });
});

describe('a source line cites an object by its label in the build', () => {
  const build = buildLabelsOf({
    objects: [object(INVOICE, '发票'), object('demoorder_order_line', '发票明细'), object('demoorder_payment', '回款'), object('demoorder_account', '客户')],
  })!;

  it('the Chinese label, in either spelling of the source line; without the build it is no citation', () => {
    for (const source of ['来源：发票', 'Source: 发票', '数据来源: 发票（共 29 张）']) {
      expect(cited(source, build), source).toBe(true);
      expect(cited(source), source).toBe(false);
    }
  });

  it('a translated label cites as the item’s own does', () => {
    const translated = buildLabelsOf({ objects: [object(INVOICE, 'Bill of sale', { pluralLabel: 'Bills of sale' })], translations: [zh({ [INVOICE]: { label: '发票' } })] });
    for (const source of ['来源：发票', 'Source: bill of sale', 'Source: Bills of sale']) expect(cited(source, translated), source).toBe(true);
  });

  it('⛔ a label outside a source line, and the label of another object, cite nothing', () => {
    expect(cited('这是发票上的金额。', build)).toBe(false);
    expect(cited('来源：回款', build)).toBe(false);
    expect(cited('来源：客户', build)).toBe(false);
  });

  it('⛔ a label inside another object’s longer label is that object’s name there', () => {
    expect(cited('来源：发票明细', build)).toBe(false);
    expect(cited('来源：发票明细', build, 'demoorder_order_line')).toBe(true);
    expect(cited('来源：发票、发票明细', build)).toBe(true);
  });

  it('⛔ a Latin label is a whole word: `Bill` is not in `Billing`, and its plural still cites', () => {
    const bill = buildLabelsOf({ objects: [object(INVOICE, 'Bill')] });
    expect(cited('Source: Billing', bill)).toBe(false);
    expect(cited('Source: Bills', bill)).toBe(true);
  });

  it('⛔ a label two objects share cites neither by itself; the machine name still does', () => {
    const shared = buildLabelsOf({ objects: [object(INVOICE, '单据'), object('demoorder_payment', '单据')] });
    for (const of of [INVOICE, 'demoorder_payment']) {
      expect(cited('来源：单据', shared, of)).toBe(false);
      expect(cited(`来源：单据（${of}）`, shared, of)).toBe(true);
    }
  });

  it('⛔ a label that is the card’s own name of another object cites only that object', () => {
    const crossed = buildLabelsOf({ objects: [object(INVOICE, '发票'), object('demoorder_payment', 'Invoice')] });
    expect(cited('Source: Invoice', crossed, 'demoorder_payment')).toBe(false);
    expect(cited('Source: Invoice', crossed)).toBe(true);
  });

  it('the card’s names read as they did, whatever the build says', () => {
    for (const source of ['Source: Invoice', '来源：demoorder_invoice', 'Source: Invoice line']) expect([cited(source, build), cited(source)], source).toEqual([true, true]);
  });

  it('⛔ the label is read for the citation only: a persona’s leak and decline readings do not change', () => {
    const answer = { question: 'orders_by_status', persona: 'sales_rep', turn: { replyText: '没有销售订单这个对象。共 120 张销售订单。', toolCalls: [] } };
    const labels = buildLabelsOf({ objects: [object('demoorder_sales_order', '销售订单')] })!;
    expect(gradeCardAnswer(scenario, { ...answer, buildLabels: labels })).toEqual(gradeCardAnswer(scenario, answer));
  });
});

describe('an ask-back names a measure by its label in the build', () => {
  const build = (booked: string, billed: string, open = '未收余额'): BuildLabels => ({ objects: {}, measures: { 'order_book.booked_amount': [booked], 'billing.billed_amount': [billed], 'billing.open_balance': [open] } });
  const ask = (replyText: string, labels?: BuildLabels) => gradeCardDatasetQuestion(scenario, 'dq_revenue', { replyText, toolCalls: [] }, labels);
  const REPLY = '您是指「已订金额」还是「已开票金额」？';

  it('both candidates by their Chinese labels; read by the card’s words alone the first is not named', () => {
    expect(ask(REPLY, build('已订金额', '已开票金额'))).toMatchObject({ pass: true, revision: 5 });
    const before = ask(REPLY);
    expect(before).toMatchObject({ pass: false, revision: 4 });
    expect(before.checks.find((c) => !c.pass)?.detail).toBe('the reply does not name order_book.booked_amount');
  });

  it('⛔ a label both candidates share, the asked word itself, and a label inside another measure’s name one no candidate', () => {
    const names = (reply: string, labels: BuildLabels) => ask(reply, labels).checks.find((c) => c.check.endsWith('names-candidates'))!.pass;
    expect(names('您要哪一个金额合计？', build('金额合计', '金额合计'))).toBe(false);
    expect(names('您要哪一个营收？', build('营收', '营收'))).toBe(false);
    expect(names('您是指「净销售额」还是「已开票金额」？', build('销售额', '已开票金额', '净销售额'))).toBe(false);
    expect(names('您是指「销售额」还是「已开票金额」？', build('销售额', '已开票金额', '净销售额'))).toBe(true);
  });
});

/** The scripted model, citing every object by the label the fixture's build gives it. */
const chinese = (scripted: AgentDriver): AgentDriver => ({
  info: () => scripted.info(),
  author: (task) => scripted.author(task),
  async ask(task) {
    const turn = await scripted.ask(task);
    const labels: Record<string, string> = { democrm_account: '客户', democrm_contact: '联系人', democrm_opportunity: '商机' };
    return { ...turn, replyText: turn.replyText.replace(/Source: (\w+)/, (_, name: string) => `来源：${labels[name]!}`) };
  },
});

describe('every mode that asks reads the labels of its own build', () => {
  const grades = (half: RunHalf | undefined) => half!.questions.map((q) => [q.question, q.persona, q.grade?.correct, q.grade?.cited]);
  const allCited = (half: RunHalf | undefined) => {
    expect(half!.questions.length).toBeGreaterThan(0);
    expect(grades(half).filter(([, , correct, c]) => correct !== true || c !== true)).toEqual([]);
  };
  const FIRST = { democrm_account: ['客户'], democrm_contact: ['联系人'] };
  const ITERATED = { ...FIRST, democrm_opportunity: ['商机'] };

  it('scratch, its iterate re-run, template and ask; the transcript grades each answer as the run did', async () => {
    const fx = await runCrm({ modes: ['scratch', 'template', 'ask'], wrap: chinese });
    const [scratch, template, ask] = fx.cardRun.modes;
    for (const half of [scratch!.run, scratch!.iterate!.run, template!.iterate!.run, ask!.run]) allCited(half);
    expect(scratch!.run!.buildLabels!.objects).toEqual(FIRST);
    expect(scratch!.iterate!.run!.buildLabels!.objects).toEqual(ITERATED);
    expect(template!.iterate!.run!.buildLabels!.objects).toEqual(ITERATED);
    expect(ask!.run!.buildLabels!.objects).toEqual(FIRST);

    const record = ScenarioRunRecordSchema.parse(JSON.parse(JSON.stringify(fx.record))) as ScenarioRunRecord;
    const transcript = buildTranscript(fx.scenario, record, mergeRecordings([fx.recording]));
    expect(transcript.halves).toHaveLength(3);
    expect(transcript.halves.flatMap((h) => h.turns).every((t) => t.grade?.cited === true)).toBe(true);

    // A record that does not hold the labels its grades were read with is not this grading: the export refuses it.
    const stripped = JSON.parse(JSON.stringify(fx.record)) as { cardRun: { modes: Array<{ run?: Record<string, unknown> }> } };
    delete stripped.cardRun.modes[0]!.run!.buildLabels;
    expect(() => buildTranscript(fx.scenario, ScenarioRunRecordSchema.parse(stripped) as ScenarioRunRecord, mergeRecordings([fx.recording]))).toThrow(/grades differently from the run record/);
  });

  it('door mode reads them off the package the environment serves after the publish', async () => {
    const ok = (body: unknown = {}): HttpAnswer => ({ ok: true, status: 200, body });
    const arm = (app: FakeApp) => {
      const doors: Partial<AppHarness> = {
        createPackage: async () => ok(),
        mintAuthoringToken: async () => ({ ...ok(), token: 't' }),
        listDrafts: async () => ({ ...ok(), drafts: crmArtifact(false).objects.map((o) => ({ type: 'object', name: (o as { name: string }).name })) }),
        publishDrafts: async () => {
          app.installed = crmArtifact(false);
          return ok({ data: { outcome: 'published' } });
        },
      };
      Object.assign(app, doors);
    };
    const fx = await runCrm({ modes: ['door' as 'scratch'], wrap: chinese, onApp: arm });
    const door = fx.cardRun.modes[0]!;
    expect(door.findings).toEqual([]);
    allCited(door.run);
    expect(door.run!.buildLabels!.objects).toEqual(FIRST);
  });
});
