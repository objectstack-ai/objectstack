// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — the names of an installed app's dashboard or report,
 * typed outside the source language, are saved as that language's
 * translation. `DashboardView.inPageEdit-36372` and
 * `ReportView.shippedReportSave-36716` pin the whole path from the page to the
 * doors; this file pins the rules: which text is a translation, what the two
 * commits write and in what order, and what the panel shows.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
// Paid at collection, never inside a case's clocked window (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const deployment = vi.hoisted(() => ({
  locales: null as null | { codes: string[]; defaultLocale: string | null; sourceLocale: string | null },
}));
vi.mock('../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => deployment.locales,
}));

import { commitStagedDashboard, DashboardEditPanel, type StagedDashboard } from './DashboardInPageEditor';
import { commitStagedReport, type StagedReport } from './reportInPageEdit';
import { planItemTexts, splitItemTexts, stagedTextLanguage, withItemTexts } from './itemTextTranslation';
import { writtenLabel, type ServedLabelPair } from './metadata-admin/inspectors/servedLabel';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { translationItemName } from './metadata-admin/translationItemWrite';

// The panel's Chinese texts, paid at collection.
await loadStudioCatalogue('zh');

const ENGLISH = { codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' };
const CARD = { id: 'open_total', type: 'metric', title: 'Open total', dataset: 'invoices', values: ['total'] };
const AGING = {
  name: 'aging',
  label: 'Receivables Aging',
  description: 'What is overdue',
  widgets: [CARD, { ...CARD, id: 'overdue', title: 'Overdue' }],
};
const REPORT = { name: 'aging', label: 'Receivables Aging', type: 'summary', dataset: 'invoices', rows: ['bucket'], values: ['total'] };
const OVERRIDE = { package: 'crm', basedOn: '1.4.0' };
const CUSTOMIZATION = { kind: 'customization', base: 'crm', basedOn: '1.4.0', pair: 'crm.custom' } as const;

/** What a box over a shown translation stores (`servedLabel.ts`). */
const over = (authored: string, served: string, text: string) => {
  const pair: ServedLabelPair = { authored, served, routed: true };
  return writtenLabel(authored, pair, 'zh-CN', text, '');
};

beforeEach(() => {
  deployment.locales = ENGLISH;
});
afterEach(cleanup);

describe('splitItemTexts', () => {
  const split = (edited: Record<string, unknown>, { language = 'zh-CN', source = false, opened = AGING as Record<string, unknown> } = {}) =>
    splitItemTexts({ opened, edited, language, source });

  it('takes the name, the description and a card title out of the document, and leaves every other change in it', () => {
    const edited = { ...AGING, label: '应收账龄', description: '逾期情况', columns: 6, widgets: [AGING.widgets[1], { ...CARD, title: '未结', type: 'bar' }] };
    expect(split(edited)).toEqual({
      body: { ...AGING, columns: 6, widgets: [AGING.widgets[1], { ...CARD, type: 'bar' }] },
      edits: { label: '应收账龄', description: '逾期情况', widgets: { open_total: '未结' } },
    });
  });

  it('CONTROL: in the source language the edit changes the text itself', () => {
    const edited = { ...AGING, label: 'Aging', widgets: [{ ...CARD, title: 'Open' }] };
    const answer = split(edited, { language: 'en', source: true });
    expect(answer).toEqual({ body: edited, edits: null });
    expect(answer.body).toBe(edited);
  });

  it('reads an edit over a shown translation as a translation, in the source language too', () => {
    const edited = { ...AGING, label: over(AGING.label, '应收账款账龄', '账龄') };
    expect(edited.label).toEqual({ default: AGING.label, 'zh-CN': '账龄' });
    expect(split(edited)).toEqual({ body: AGING, edits: { label: '账龄' } });
    expect(split(edited, { source: true })).toEqual({ body: AGING, edits: { label: '账龄' } });
  });

  it('an emptied box drops the translation and keeps the text the other languages read', () => {
    expect(split({ ...AGING, label: over(AGING.label, '应收账款账龄', '') })).toEqual({ body: AGING, edits: { label: null } });
    expect(split({ ...AGING, description: '' })).toEqual({ body: AGING, edits: { description: null } });
  });

  it('a description typed where there was none is the translation alone', () => {
    const { description: _none, ...opened } = AGING;
    expect(split({ ...opened, description: '逾期情况' }, { opened })).toEqual({ body: opened, edits: { description: '逾期情况' } });
  });

  it('leaves alone a text stored per language, and a card added in the same edit', () => {
    const opened = { ...AGING, label: { en: 'Receivables Aging', 'zh-CN': '账龄' } };
    const edited = { ...opened, label: { ...opened.label, 'zh-CN': '应收账龄' }, widgets: [...AGING.widgets, { ...CARD, id: 'new', title: '新卡片' }] };
    expect(split(edited, { opened })).toEqual({ body: edited, edits: null });
  });
});

describe('planItemTexts', () => {
  const edited = { ...AGING, label: '应收账龄' };

  it('names the language by the deployment\'s own code', async () => {
    deployment.locales = { codes: ['en', 'zh'], defaultLocale: 'en', sourceLocale: 'en' };
    expect(await planItemTexts({ opened: AGING, edited, language: 'zh-CN' })).toEqual({
      body: AGING,
      translation: { locale: 'zh', edits: { label: '应收账龄' } },
    });
  });

  it('with the languages unread, a typed text is a translation: it changes nobody else\'s', async () => {
    deployment.locales = null;
    expect((await planItemTexts({ opened: AGING, edited, language: 'zh-CN' })).translation).toEqual({ locale: 'zh-CN', edits: { label: '应收账龄' } });
  });
});

describe('stagedTextLanguage', () => {
  const zh = { opened: AGING, language: 'zh-CN' };

  it('a staged name keeps the language it was typed in when the console\'s language changes before the Save', () => {
    expect(stagedTextLanguage({ ...zh, edited: { ...AGING, label: '应收账龄' } }, 'en')).toBe('zh-CN');
    expect(stagedTextLanguage({ ...zh, edited: { ...AGING, columns: 6 } }, 'en')).toBe('en');
    expect(stagedTextLanguage({ opened: AGING, edited: AGING }, 'en')).toBe('en');
  });
});

describe('withItemTexts', () => {
  it('sets and drops texts, keeps the item\'s other keys, and answers null for no change', () => {
    const stored = { dashboards: { other: { label: '其他' }, aging: { label: '账龄', widgets: { overdue: { title: '逾期', description: '说明' } } } } };
    expect(withItemTexts(stored, 'dashboard', 'aging', { label: null, widgets: { overdue: null, open_total: '未结' } })).toEqual({
      dashboards: { other: { label: '其他' }, aging: { widgets: { overdue: { description: '说明' }, open_total: { title: '未结' } } } },
    });
    expect(withItemTexts(stored, 'dashboard', 'aging', { label: '账龄' })).toBeNull();
    expect(withItemTexts({}, 'report', 'aging', { label: null })).toBeNull();
  });
});

describe('translationItemName', () => {
  it('is one item per thing and language, starting with a letter', () => {
    expect(translationItemName('aging', 'dashboard', 'zh-CN')).toBe('aging_dashboard_zh_cn');
    expect(translationItemName('2026_aging', 'report', 'pt-BR')).toBe('report_2026_aging_report_pt_br');
    expect(translationItemName('2026_plan', 'fields', 'ja', 'object')).toBe('object_2026_plan_fields_ja');
  });
});

/** A client over which nothing of the pair is stored yet. */
function makeClient() {
  return {
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async () => ({ code: null, overlay: null, effective: null })),
    save: vi.fn(async (..._args: any[]) => ({ version: 'v1' })),
    publish: vi.fn(async (..._args: any[]) => ({})),
    reset: vi.fn(async (..._args: any[]) => ({})),
  };
}
const doors = { listPackages: vi.fn(async () => new Map()), ensureCustomization: vi.fn(async () => ({ packageId: 'crm.custom', writable: true })) };
const dashboardTexts = { pendingDraft: 'pending', saveFailed: 'failed', changedElsewhere: 'moved' };
const saved = (client: ReturnType<typeof makeClient>) => client.save.mock.calls.map(([type, name, body]) => [`${type}/${name}`, body]);

describe('the commit of an installed app\'s dashboard', () => {
  const commit = (client: ReturnType<typeof makeClient>, staged: Partial<StagedDashboard>) =>
    commitStagedDashboard(
      'aging',
      { target: CUSTOMIZATION, draft: AGING, published: AGING, shipped: AGING, language: 'zh-CN', ...staged },
      { client: client as any, doors: doors as any, texts: dashboardTexts },
    );

  it('writes the translation, then the dashboard with the names it was opened with', async () => {
    const client = makeClient();
    await commit(client, { draft: { ...AGING, label: '应收账龄' } });
    expect(saved(client)).toEqual([
      ['translation/aging_dashboard_zh_cn', { name: 'aging_dashboard_zh_cn', locale: 'zh-CN', dashboards: { aging: { label: '应收账龄' } } }],
      ['dashboard/aging', { ...AGING, overrides: OVERRIDE }],
    ]);
    expect(client.publish.mock.calls.map(([type, , options]) => [type, options.packageId])).toEqual([
      ['translation', 'crm.custom'],
      ['dashboard', 'crm.custom'],
    ]);
  });

  it('writes the translation alone where the dashboard is customized already and nothing else changed', async () => {
    const client = makeClient();
    const published = { ...AGING, overrides: OVERRIDE };
    await commit(client, { published, draft: { ...published, label: '应收账龄' } });
    expect(saved(client).map(([item]) => item)).toEqual(['translation/aging_dashboard_zh_cn']);
  });

  it('CONTROL: typed in the source language, the name itself is written and no translation', async () => {
    const client = makeClient();
    await commit(client, { draft: { ...AGING, label: 'Aging' }, language: 'en' });
    expect(saved(client)).toEqual([['dashboard/aging', { ...AGING, label: 'Aging', overrides: OVERRIDE }]]);
  });

  it('CONTROL: a package that can be written is the author\'s own, and its name is stored as typed', async () => {
    const client = makeClient();
    await commit(client, { target: { kind: 'package', packageId: 'mine' }, draft: { ...AGING, label: '应收账龄' } });
    expect(saved(client)).toEqual([['dashboard/aging', { ...AGING, label: '应收账龄' }]]);
  });

  it('a refused translation refuses the save, and the dashboard is not written', async () => {
    const client = makeClient();
    client.publish.mockRejectedValueOnce(new Error('no'));
    await expect(commit(client, { draft: { ...AGING, label: '应收账龄' } })).rejects.toThrow('no');
    expect(saved(client).map(([item]) => item)).toEqual(['translation/aging_dashboard_zh_cn']);
    // The draft this save wrote does not stay behind.
    expect(client.reset).toHaveBeenCalledWith('translation', 'aging_dashboard_zh_cn', expect.objectContaining({ state: 'draft', packageId: 'crm.custom' }));
  });
});

describe('the commit of an installed app\'s report', () => {
  it('writes the translation, then the report with the names it was opened with', async () => {
    const client = makeClient();
    const staged: StagedReport = {
      target: CUSTOMIZATION,
      draft: { ...REPORT, label: '应收账龄', description: '逾期情况' },
      authored: REPORT,
      published: REPORT,
      language: 'zh-CN',
    };
    await commitStagedReport('aging', staged, {
      client: client as any,
      doors: doors as any,
      texts: { pendingDraft: 'pending', noVersion: () => 'version', changedElsewhere: 'moved' },
    });
    expect(saved(client)).toEqual([
      [
        'translation/aging_report_zh_cn',
        { name: 'aging_report_zh_cn', locale: 'zh-CN', reports: { aging: { label: '应收账龄', description: '逾期情况' } } },
      ],
      ['report/aging', { ...REPORT, overrides: OVERRIDE }],
    ]);
  });
});

describe('the dashboard panel in a Chinese console', () => {
  const SERVED = { ...AGING, label: '应收账款账龄', description: '逾期情况', widgets: [{ ...CARD, title: '未结总额' }, AGING.widgets[1]] };

  function Host({ namesTranslated = true, language = 'zh-CN' }: { namesTranslated?: boolean; language?: string }) {
    const [draft, setDraft] = React.useState<Record<string, unknown>>(AGING);
    return (
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <DashboardEditPanel
          name="aging"
          draft={draft}
          selection={null}
          onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          onSelectionChange={() => {}}
          revealFilters={false}
          onFiltersRevealed={() => {}}
          served={SERVED}
          published={AGING}
          namesTranslated={namesTranslated}
        />
        <output data-testid="draft-label">{JSON.stringify(draft.label)}</output>
      </I18nProvider>
    );
  }
  const boxes = () => screen.getAllByRole('textbox') as HTMLInputElement[];

  it('shows the names its readers see and says in which language an edit shows', async () => {
    render(<Host />);
    expect(await screen.findByTestId('dashboard-edit-language-note')).toHaveTextContent('新名称只在中文');
    expect(boxes()[0].value).toBe('应收账款账龄');
    expect(boxes()[1].value).toBe('逾期情况');
  });

  it('an edit keeps the English name beside it, and the box can be emptied', async () => {
    render(<Host />);
    fireEvent.change(boxes()[0], { target: { value: '账龄' } });
    expect(screen.getByTestId('draft-label')).toHaveTextContent(JSON.stringify({ default: 'Receivables Aging', 'zh-CN': '账龄' }));
    fireEvent.change(boxes()[0], { target: { value: '' } });
    expect(boxes()[0].value).toBe('');
  });

  it('CONTROL: nothing is said for a dashboard whose names are stored as typed', async () => {
    render(<Host namesTranslated={false} />);
    await Promise.resolve();
    expect(boxes()[0].value).toBe('应收账款账龄');
    expect(screen.queryByTestId('dashboard-edit-language-note')).toBeNull();
  });
});
