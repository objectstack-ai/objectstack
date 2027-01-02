// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — a dashboard or a report renamed in the design mode of an
 * app installed as an editable copy, which stores a translation of its name in
 * every language it shipped with. The mode's Save wrote the name alone, and
 * readers kept the stored translation.
 */

// Loaded by the code under test with `import()`: paid here, never inside a test's own clock.
import '@objectstack/spec/kernel';
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
}));

import { commitStagedDashboard } from './DashboardInPageEditor';
import { commitStagedReport } from './reportInPageEdit';

type Body = Record<string, any>;
const COPY = { kind: 'package', packageId: 'com.example.crm-copy' } as const;
const DASHBOARD: Body = {
  name: 'pipeline',
  label: 'Pipeline',
  widgets: [{ id: 'won', type: 'metric', title: 'Won', dataset: 'deals', values: ['count'] }],
};
const REPORT: Body = { name: 'stages', label: 'Stage Summary', type: 'summary', dataset: 'deals', rows: ['stage'], values: ['count'] };
const TEXTS = { pendingDraft: 'pending', changedElsewhere: 'moved' };

const ITEMS = (): Body[] => [
  { name: 'crm_en', locale: 'en', reports: { stages: { label: 'Stage Summary' } }, dashboards: { pipeline: { label: 'Pipeline', widgets: { won: { title: 'Won' } } } }, messages: { hi: 'Hi' } },
  { name: 'crm_zh_cn', locale: 'zh-CN', reports: { stages: { label: '阶段汇总' } }, dashboards: { pipeline: { label: '销售管道', widgets: { won: { title: '赢单' } } } }, messages: { hi: '你好' } },
];

function makeClient(items = ITEMS()) {
  const writes: Array<[string, Body]> = [];
  return {
    writes,
    list: async () => structuredClone(items),
    getDraft: async () => null,
    layered: async (_type: string, name: string) => {
      const held = items.find((item) => item.name === name) ?? null;
      return { code: null, overlay: structuredClone(held), effective: structuredClone(held) };
    },
    save: async (type: string, name: string, body: Body) => {
      writes.push([`${type}/${name}`, body]);
      return { version: 'v1' };
    },
    publish: async () => ({}),
    reset: async () => ({}),
  };
}
type Client = ReturnType<typeof makeClient>;

const saveDashboard = (client: Client, draft: Body, language: string) =>
  commitStagedDashboard(
    'pipeline',
    { target: COPY, draft, published: DASHBOARD, shipped: null, language },
    { client: client as never, texts: { ...TEXTS, saveFailed: 'failed' } },
  );
const saveReport = (client: Client, draft: Body, language: string) =>
  commitStagedReport(
    'stages',
    { target: COPY, draft, authored: REPORT, published: REPORT, language },
    { client: client as never, texts: { ...TEXTS, noVersion: () => 'version' } },
  );

describe('a report renamed in an app installed as a copy', () => {
  it('in the source language: the name and its stored translation', async () => {
    const client = makeClient();
    await saveReport(client, { ...REPORT, label: 'Deals by stage' }, 'en');
    const [en] = ITEMS();
    en!.reports.stages.label = 'Deals by stage';
    expect(client.writes).toEqual([['translation/crm_en', en], ['report/stages', { ...REPORT, label: 'Deals by stage' }]]);
  });

  it('in another language: the stored translation alone', async () => {
    const client = makeClient();
    // What the Name box stages over a translation it shows (`writtenLabel`).
    await saveReport(client, { ...REPORT, label: { default: 'Stage Summary', 'zh-CN': '阶段分布' } }, 'zh-CN');
    const zh = ITEMS()[1]!;
    zh.reports.stages.label = '阶段分布';
    expect(client.writes).toEqual([['translation/crm_zh_cn', zh]]);
  });
});

describe.each([
  ['dashboard', DASHBOARD, commitStagedDashboard] as const,
  ['report', REPORT, commitStagedReport] as const,
])('a %s of it that somebody else renamed since it was opened (ADR-0171 D5)', (type, opened, commit) => {
  const theirs = { ...opened, label: 'Theirs', description: 'For the board' };
  const save = async (answer: 'ours' | 'theirs' | 'cancel', language = 'en', label: unknown = 'Mine') => {
    const client = makeClient();
    const { layered } = client;
    client.layered = async (asked, name) =>
      asked === type ? { code: null, overlay: structuredClone(theirs), effective: structuredClone(theirs), overlayVersion: 'v2' } : layered(asked, name);
    const staged = { target: COPY, draft: { ...opened, label }, published: opened, authored: opened, shipped: null, language, publishPin: { ifMatch: 'v1' } };
    const texts = { ...TEXTS, saveFailed: 'failed', noVersion: () => 'version' };
    const outcome = commit(opened.name, staged, { client: client as never, texts, askClash: async () => answer });
    return { client, outcome };
  };

  it.each([['ours', 'Mine'], ['theirs', 'Theirs']] as const)('the author takes %s: the name and its stored translation are %s', async (answer, label) => {
    const { client, outcome } = await save(answer);
    await outcome;
    const [en] = ITEMS();
    en![`${type}s`][opened.name].label = label;
    expect(client.writes).toEqual([['translation/crm_en', en], [`${type}/${opened.name}`, { ...theirs, label }]]);
  });

  it('in another language: its translation alone is the author\'s, so nothing is asked and the item is not written', async () => {
    const { client, outcome } = await save('cancel', 'zh-CN', { default: opened.label, 'zh-CN': '我的' });
    await outcome;
    const zh = ITEMS()[1]!;
    zh[`${type}s`][opened.name].label = '我的';
    expect(client.writes).toEqual([['translation/crm_zh_cn', zh]]);
  });

  it('the author goes on editing: nothing is written, the translation neither', async () => {
    const { client, outcome } = await save('cancel');
    await expect(outcome).rejects.toThrow('moved');
    expect(client.writes).toEqual([]);
  });
});

describe('a dashboard changed in an app installed as a copy', () => {
  it('a card renamed and moved in another language: the title is the translation, the move the dashboard’s', async () => {
    const client = makeClient();
    const layout = { x: 0, y: 0, w: 6, h: 2 };
    await saveDashboard(client, { ...DASHBOARD, widgets: [{ ...DASHBOARD.widgets[0], title: '已赢单', layout }] }, 'zh-CN');
    const zh = ITEMS()[1]!;
    zh.dashboards.pipeline.widgets.won.title = '已赢单';
    expect(client.writes).toEqual([
      ['translation/crm_zh_cn', zh],
      ['dashboard/pipeline', { ...DASHBOARD, widgets: [{ ...DASHBOARD.widgets[0], layout }] }],
    ]);
  });

  it.each(['en', 'zh-CN'])('CONTROL: an app with no stored translation is saved as before (%s)', async (language) => {
    const client = makeClient([]);
    await saveDashboard(client, { ...DASHBOARD, label: 'Funnel' }, language);
    await saveReport(client, { ...REPORT, label: 'Funnel' }, language);
    expect(client.writes).toEqual([['dashboard/pipeline', { ...DASHBOARD, label: 'Funnel' }], ['report/stages', { ...REPORT, label: 'Funnel' }]]);
  });
});
