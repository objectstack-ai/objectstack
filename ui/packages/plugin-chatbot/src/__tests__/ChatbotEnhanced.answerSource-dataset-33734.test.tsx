/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#33734 — an answer computed through `query_dataset` draws its
 * `provenance` block (`DatasetProvenanceSchema`, ADR-0149 D3) in the turn's
 * "How this was computed" block: the dataset, each metric, the grouping and
 * the caller's filter. The object-query `source` block draws as it did.
 *
 * The turns are built from wire parts through `uiMessageToChatMessage`, so
 * the lift (`detectAnswerSource`) and the draw are pinned together, the way a
 * streamed or reloaded conversation reaches the chat. The fixture is a
 * `query_dataset` answer the published output contract accepts.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider, en } from '@object-ui/i18n';
import { DATE_MACRO_TOKENS, DATE_RANGE_PRESETS } from '@objectstack/spec/data';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { DatasetProvenanceSchema, ObjectQuerySourceSchema, QUERY_DATASET_TOOL_NAME, QueryDatasetOutputSchema } from '@objectstack/spec/ai';
import { detectAnswerSource, uiMessageToChatMessage } from '../mapMessages';

afterEach(cleanup);

/** A value that sits in the tool payload beside `provenance` and must never be drawn. */
const SENTINEL = 'PAYLOAD_SENTINEL_33734';

const PROVENANCE = {
  kind: 'dataset',
  dataset: { name: 'sales_analysis', label: 'Sales analysis' },
  measures: [
    {
      name: 'total_amount',
      label: 'Revenue',
      description: 'Closed-won amount, before refunds',
    },
    { name: 'deal_count', label: '' },
  ],
  dimensions: [
    { name: 'stage', label: 'Stage' },
    { name: 'owner', label: 'Owner' },
  ],
  runtimeFilter: { region: 'EMEA', amount: { $gte: 1000 } },
} as const;

/** A `query_dataset` answer: rows and fields, then `provenance`, `rowCount`, `truncated`. */
const ANSWER = {
  rows: [{ stage: SENTINEL, owner: 'u1', total_amount: 1200, deal_count: 2 }],
  fields: [
    { name: 'stage', type: 'string', label: 'Stage' },
    { name: 'total_amount', type: 'number', label: 'Revenue' },
  ],
  provenance: PROVENANCE,
  rowCount: 1,
  truncated: false,
};

/** The service-ai wire form: the tool's JSON inside a `{ type: 'text', value }` wrapper. */
const wrapped = (body: unknown) => ({ type: 'text', value: JSON.stringify(body) });

const toolPart = (toolCallId: string, toolName: string, output: unknown) => ({
  type: `tool-${toolName}`,
  toolCallId,
  state: 'output-available',
  input: { datasetName: 'sales_analysis', note: SENTINEL },
  output,
});

const turn = (parts: unknown[]) =>
  uiMessageToChatMessage({
    id: 'a1',
    role: 'assistant',
    parts: [...parts, { type: 'text', text: 'Revenue in EMEA is 1,200.' }],
  } as never);

const question = { id: 'u1', role: 'user' as const, content: 'What is our EMEA revenue by stage?' };

const datasetPart = (answer: unknown = ANSWER) => toolPart('t1', QUERY_DATASET_TOOL_NAME, wrapped(answer));

const renderTurn = (parts: unknown[]) =>
  render(<ChatbotEnhanced messages={[question, turn(parts)]} />);

const openBlock = () => fireEvent.click(screen.getByRole('button', { name: 'How this was computed' }));

describe('objectstack#33734 — the fixture is a query_dataset answer the contract accepts', () => {
  it('QueryDatasetOutputSchema accepts the answer', () => {
    expect(QueryDatasetOutputSchema.safeParse(ANSWER).success).toBe(true);
  });
});

describe('objectstack#33734 — detectAnswerSource lifts a dataset provenance block', () => {
  it('lifts the provenance alone, through the published contract', () => {
    const lifted = detectAnswerSource(
      wrapped({ ...ANSWER, provenance: { ...PROVENANCE, secret: SENTINEL } }),
    );
    expect(lifted).toEqual(PROVENANCE);
    expect(JSON.stringify(lifted)).not.toContain(SENTINEL);
  });

  it('a provenance the contract refuses lifts nothing', () => {
    expect(detectAnswerSource(wrapped({ ...ANSWER, provenance: { ...PROVENANCE, kind: 'object' } }))).toBeUndefined();
    expect(detectAnswerSource(wrapped({ ...ANSWER, provenance: { ...PROVENANCE, measures: 'Revenue' } }))).toBeUndefined();
    expect(DatasetProvenanceSchema.safeParse({ ...PROVENANCE, dataset: 'sales_analysis' }).success).toBe(false);
    expect(detectAnswerSource(wrapped({ ...ANSWER, provenance: { ...PROVENANCE, dataset: 'sales_analysis' } }))).toBeUndefined();
  });
});

describe('objectstack#33734 — a query_dataset answer draws its provenance', () => {
  it('shows the dataset, each metric, the grouping and the filter', () => {
    renderTurn([datasetPart()]);
    openBlock();
    const section = screen.getByTestId('answer-source-dataset-section');
    expect(section).toHaveAttribute('data-dataset', 'sales_analysis');

    expect(within(section).getByTestId('answer-source-dataset')).toHaveTextContent(/^Sales analysis$/);

    const metrics = within(within(section).getByTestId('answer-source-metrics')).getAllByRole('listitem');
    // The label, with the name beside it; the name alone where the label is empty.
    expect(metrics.map((m) => m.querySelector('[data-testid="answer-source-metric-label"]')?.textContent)).toEqual([
      'Revenue',
      'deal_count',
    ]);
    expect(metrics.map((m) => m.querySelector('[data-testid="answer-source-metric-name"]')?.textContent ?? null)).toEqual([
      'total_amount',
      null,
    ]);
    expect(metrics[0]).toHaveTextContent('Closed-won amount, before refunds');

    expect(section).toHaveTextContent('Grouped byStage, Owner');

    const rows = within(within(section).getByTestId('answer-source-filter')).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'region Equals EMEA',
      'AND amount Greater than or equal 1000',
    ]);

    // An object-query section is not drawn for a dataset answer, and nothing
    // of the rows or the arguments reaches the block.
    expect(screen.queryByTestId('answer-source-section')).toBeNull();
    expect(screen.queryByTestId('answer-source-scope')).toBeNull();
    expect(document.body).not.toHaveTextContent(SENTINEL);
  });

  it('a selection with no filter and no dimensions says no filter was added and draws no grouping', () => {
    const { runtimeFilter: _omit, ...bare } = PROVENANCE;
    renderTurn([datasetPart({ ...ANSWER, provenance: { ...bare, dimensions: [] } })]);
    openBlock();
    const section = screen.getByTestId('answer-source-dataset-section');
    expect(within(section).queryByTestId('answer-source-filter')).toBeNull();
    expect(within(section).getByTestId('answer-source-no-added-filter')).toHaveTextContent(
      'No filter added to the dataset definition',
    );
    expect(section).not.toHaveTextContent('Grouped by');
    // A dataset answer is not "all records": the dataset's own definition still applies.
    expect(section).not.toHaveTextContent('All records');
  });

  it('a filter that does not lower to flat rows is drawn as served', () => {
    const nested = { $or: [{ region: 'EMEA' }, { $and: [{ amount: { $gt: 1 } }] }] };
    renderTurn([datasetPart({ ...ANSWER, provenance: { ...PROVENANCE, runtimeFilter: nested } })]);
    openBlock();
    const section = screen.getByTestId('answer-source-dataset-section');
    expect(within(section).getByTestId('answer-source-filter-served')).toHaveTextContent(JSON.stringify(nested));
  });

  it('a turn with a dataset answer and an object-query answer draws one block with both, in call order', () => {
    renderTurn([
      datasetPart(),
      toolPart(
        't2',
        'query_records',
        wrapped({ source: { object: 'crm_opportunity', scope: 'visible_to_you', line: 'Read the matching records' } }),
      ),
    ]);
    openBlock();
    expect(screen.getAllByTestId('answer-source')).toHaveLength(1);
    const block = screen.getByTestId('answer-source');
    const sections = block.querySelectorAll('[data-testid="answer-source-dataset-section"], [data-testid="answer-source-section"]');
    expect(Array.from(sections).map((s) => s.getAttribute('data-testid'))).toEqual([
      'answer-source-dataset-section',
      'answer-source-section',
    ]);
  });

  it('CONTROL: an object-query answer draws as it did, with no dataset section', () => {
    renderTurn([
      toolPart(
        't1',
        'aggregate_data',
        wrapped({
          rows: [],
          source: {
            object: 'crm_opportunity',
            label: 'Opportunities',
            filter: { stage: 'open' },
            scope: 'visible_to_you',
            records: 7,
            line: 'Summed the amount of 7 open opportunities',
          },
        }),
      ),
    ]);
    openBlock();
    expect(screen.queryByTestId('answer-source-dataset-section')).toBeNull();
    const section = screen.getByTestId('answer-source-section');
    expect(section).toHaveTextContent('ObjectOpportunities');
    expect(within(section).getAllByRole('listitem').map((r) => r.textContent)).toEqual(['stage Equals open']);
    expect(screen.getByTestId('answer-source-records')).toHaveTextContent(/^7$/);
    expect(screen.getByTestId('answer-source-scope')).toHaveTextContent('Only records visible to you');
  });

  it('CONTROL: a query_dataset result with no provenance (a refusal) draws no block', () => {
    renderTurn([
      datasetPart({ error: { code: 'NOT_FOUND', status: 404, message: 'Dataset not found' } }),
    ]);
    expect(screen.getByText('Revenue in EMEA is 1,200.')).toBeInTheDocument();
    expect(screen.queryByTestId('answer-source')).toBeNull();
    expect(screen.queryByRole('button', { name: 'How this was computed' })).toBeNull();
  });

  it('reads the shipped zh pack', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ChatbotEnhanced messages={[question, turn([datasetPart()])]} />
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '计算方式' }));
    const section = screen.getByTestId('answer-source-dataset-section');
    expect(section).toHaveTextContent('数据集Sales analysis');
    expect(section).toHaveTextContent('指标');
  });
});

/**
 * objectstack#43411 — the block says whose records the figures cover and which
 * date window was asked for, both read off `provenance` (`scope`, `dateRanges`).
 */
describe('objectstack#43411 — a metric answer states its row scope and its date windows', () => {
  const { runtimeFilter: _filter, ...BARE } = PROVENANCE;
  const Q3 = { name: 'closed_on', label: 'Close date', dateRange: ['2026-07-01', '2026-09-30'] };

  /** The open block of an answer carrying `members`, as its section, in `language`'s shipped pack. */
  const section = async (members: Record<string, unknown>, language = 'en') => {
    const answer = { ...ANSWER, provenance: { ...BARE, ...members } };
    expect(QueryDatasetOutputSchema.safeParse(answer).success).toBe(true);
    const { container } = render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <ChatbotEnhanced messages={[question, turn([datasetPart(answer)])]} />
      </I18nProvider>,
    );
    await waitFor(() => expect(container.querySelector('[data-testid="answer-source"] button')).not.toBeNull());
    fireEvent.click(container.querySelector('[data-testid="answer-source"] button')!);
    return screen.getByTestId('answer-source-dataset-section');
  };
  const windows = (el: HTMLElement) =>
    within(within(el).getByTestId('answer-source-date-ranges')).getAllByRole('listitem').map((li) => li.textContent);

  it.each([
    ['en', 'Only records visible to you'],
    ['zh', '仅包含你可见的记录'],
    ['ja', 'あなたが閲覧できるレコードのみ'],
    ['de', 'Nur Datensätze, die Sie sehen können'],
  ])('%s: `visible_to_you` is said in words', async (language, line) => {
    const el = await section({ scope: 'visible_to_you' }, language);
    await waitFor(() => expect(within(el).getByTestId('answer-source-scope')).toHaveTextContent(line));
  });

  it('`all_records`, and a block with no scope, say nothing', async () => {
    for (const members of [{ scope: 'all_records' }, {}]) {
      expect(within(await section(members)).queryByTestId('answer-source-scope')).toBeNull();
      cleanup();
    }
  });

  it('a window is in the Filter row, and "no filter" is not said', async () => {
    const el = await section({ dateRanges: [Q3] });
    expect(windows(el)).toEqual(['Close date Between 2026-07-01 – 2026-09-30']);
    expect(within(el).queryByTestId('answer-source-no-added-filter')).toBeNull();
    expect(within(el).queryByTestId('answer-source-filter')).toBeNull();
  });

  it('CONTROL: with no window and no filter, "no filter" is said', async () => {
    const el = await section({ scope: 'all_records' });
    expect(within(el).getByTestId('answer-source-no-added-filter')).toBeInTheDocument();
    expect(within(el).queryByTestId('answer-source-date-ranges')).toBeNull();
  });

  it('two windows are two rows; an unlabelled dimension is named by its name', async () => {
    const el = await section({ dateRanges: [Q3, { name: 'created_on', label: '', dateRange: ['2026-01-01', '2026-01-01'] }] });
    expect(windows(el)).toEqual([
      'Close date Between 2026-07-01 – 2026-09-30',
      'AND created_on Between 2026-01-01 – 2026-01-01',
    ]);
  });

  it.each([
    ['a preset name', 'last_30_days', 'Close date Last 30 days', 'Close date 近 30 天'],
    ['the tokens of a preset', ['{current_quarter_start}', '{current_quarter_end}'], 'Close date This quarter', 'Close date 本季度'],
    ['a date and a token', ['2026-07-01', '{today}'], 'Close date Between 2026-07-01 – Today', 'Close date 介于 2026-07-01 – 今天'],
    ['a token no preset names', ['{45_days_ago}', '{today}'], 'Close date Between {45_days_ago} – Today', 'Close date 介于 {45_days_ago} – 今天'],
  ])('%s is drawn in the reader\'s words', async (_case, dateRange, en, zh) => {
    const dateRanges = [{ ...Q3, dateRange }];
    expect(windows(await section({ dateRanges }))).toEqual([en]);
    cleanup();
    const el = await section({ dateRanges }, 'zh');
    await waitFor(() => expect(windows(el)).toEqual([zh]));
  });

  it('every preset the contract declares reads as the `en` pack writes it, with no locale provider too', () => {
    for (const preset of DATE_RANGE_PRESETS) {
      renderTurn([datasetPart({ ...ANSWER, provenance: { ...BARE, dateRanges: [{ ...Q3, dateRange: preset }] } })]);
      openBlock();
      expect(windows(screen.getByTestId('answer-source-dataset-section'))).toEqual([
        `Close date ${(en.dashboard.filters.range as Record<string, string>)[preset]}`,
      ]);
      cleanup();
    }
  });

  it('a window and a filter are both drawn, joined by AND', async () => {
    const el = await section({ dateRanges: [Q3], runtimeFilter: PROVENANCE.runtimeFilter });
    expect(windows(el)).toEqual(['Close date Between 2026-07-01 – 2026-09-30']);
    expect(within(within(el).getByTestId('answer-source-filter')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'AND region Equals EMEA',
      'AND amount Greater than or equal 1000',
    ]);
  });

  it('an OR filter beside a window keeps its own logic under one AND, and an empty filter adds nothing', async () => {
    const either = await section({ dateRanges: [Q3], runtimeFilter: { $or: [{ region: 'EMEA' }, { region: 'APAC' }] } });
    const list = within(either).getByTestId('answer-source-filter');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['region Equals EMEA', 'OR region Equals APAC']);
    expect(list.parentElement?.previousElementSibling).toHaveTextContent(/^AND$/);
    cleanup();
    const empty = await section({ dateRanges: [Q3], runtimeFilter: {} });
    expect(within(empty).queryByTestId('answer-source-filter')).toBeNull();
    expect(empty).not.toHaveTextContent('AND');
  });

  it('a conversation stored before the two facts existed draws as it did', async () => {
    const el = await section({ runtimeFilter: PROVENANCE.runtimeFilter });
    expect(within(within(el).getByTestId('answer-source-filter')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'region Equals EMEA',
      'AND amount Greater than or equal 1000',
    ]);
    expect(within(el).queryByTestId('answer-source-date-ranges')).toBeNull();
    expect(within(el).queryByTestId('answer-source-scope')).toBeNull();
  });

  it('a reload keeps both: the stored copy lifts to itself again', () => {
    const stated = { ...BARE, dateRanges: [Q3], scope: 'visible_to_you' };
    const stored = JSON.parse(JSON.stringify(detectAnswerSource(wrapped({ ...ANSWER, provenance: stated }))));
    expect(stored).toEqual(stated);
    expect(detectAnswerSource({ provenance: stored })).toEqual(stated);
  });

  /**
   * objectstack#43847 — the filter beside a window reads as the window does: a
   * field by its label (`filterFields`), a date token in words.
   */
  describe('objectstack#43847 — a filter condition reads like the date window beside it', () => {
    const CLOSED_ON = { name: 'closed_on', label: 'Close date' };
    const conditions = (el: HTMLElement) =>
      within(within(el).getByTestId('answer-source-filter')).getAllByRole('listitem').map((li) => li.textContent);

    it.each([
      ['en', 'Close date Today', ['AND Close date Equals Today', 'AND Region Equals EMEA']],
      ['zh', 'Close date 今天', ['且 Close date 等于 今天', '且 Region 等于 EMEA']],
    ])('%s: a window and a filter on one date field', async (language, window, filter) => {
      const el = await section(
        {
          dateRanges: [{ ...CLOSED_ON, dateRange: 'today' }],
          runtimeFilter: { closed_on: '{today}', region: 'EMEA' },
          filterFields: [CLOSED_ON, { name: 'region', label: 'Region' }],
        },
        language,
      );
      await waitFor(() => expect(conditions(el)).toEqual(filter));
      expect(windows(el)).toEqual([window]);
      expect(el).not.toHaveTextContent('closed_on');
      // The machine name is on the label's tooltip, in both rows.
      expect(within(el).getAllByTitle('closed_on').map((label) => label.textContent)).toEqual(['Close date', 'Close date']);
    });

    it.each([
      ['en', { needs_analysis: 'Needs Analysis', proposal: 'Proposal' }, ['Stage In Needs Analysis, Proposal, on_hold', 'AND Stage Does not equal Proposal']],
      ['zh', { needs_analysis: '需求分析', proposal: '方案报价' }, ['Stage 属于 需求分析、方案报价、on_hold', '且 Stage 不等于 方案报价']],
    ])('objectstack#45042 — %s: a select value reads by its option label, the stored value on its tooltip', async (language, labels, filter) => {
      const options = Object.entries(labels).map(([value, label]) => ({ value, label }));
      const el = await section(
        {
          runtimeFilter: { $and: [{ stage: { $in: ['needs_analysis', 'proposal', 'on_hold'] } }, { stage: { $ne: 'proposal' } }] },
          filterFields: [{ name: 'stage', label: 'Stage', options }],
        },
        language,
      );
      await waitFor(() => expect(conditions(el)).toEqual(filter));
      expect(within(el).getAllByTestId('answer-source-filter-option').map((v) => [v.title, v.textContent])).toEqual([
        ['needs_analysis', labels.needs_analysis],
        ['proposal', labels.proposal],
        ['proposal', labels.proposal],
      ]);
    });

    it.each([
      ['en', 'Website', ['Channels Contains Website', 'AND Channels Does not contain fax', 'AND Notes Contains web']],
      ['zh', '官网', ['Channels 包含 官网', '且 Channels 不包含 fax', '且 Notes 包含 web']],
    ])('objectstack#45369 — %s: a contains reads by the option the answer lists, else as sent', async (language, label, filter) => {
      const el = await section(
        {
          dimensions: [{ name: 'channels', label: 'Channels' }, { name: 'owner', label: 'Owner' }],
          runtimeFilter: {
            $and: [{ channels: { $contains: 'web' } }, { channels: { $notContains: 'fax' } }, { notes: { $contains: 'web' } }],
          },
          filterFields: [
            { name: 'channels', label: 'Channels', options: [{ value: 'web', label }] },
            { name: 'notes', label: 'Notes' },
          ],
        },
        language,
      );
      await waitFor(() => expect(conditions(el)).toEqual(filter));
      expect(within(el).getAllByTestId('answer-source-filter-option').map((v) => [v.title, v.textContent])).toEqual([['web', label]]);
      expect(el).toHaveTextContent(language === 'zh' ? 'Channels、Owner' : 'Channels, Owner');
    });

    it('objectstack#45042 — the text of a contains and an unlisted value are drawn as sent', async () => {
      const el = await section({
        runtimeFilter: { stage: { $contains: 'proposal' }, region: 'proposal' },
        filterFields: [{ name: 'stage', label: 'Stage' }, { name: 'region', label: 'Region' }],
      });
      expect(conditions(el)).toEqual(['Stage Contains proposal', 'AND Region Equals proposal']);
      expect(within(el).queryByTestId('answer-source-filter-option')).toBeNull();
    });

    it('a field with no label keeps its machine name, beside one that has a label', async () => {
      const el = await section({ runtimeFilter: { closed_on: '{yesterday}', amount: { $gte: 1000 } }, filterFields: [CLOSED_ON] });
      expect(conditions(el)).toEqual(['Close date Equals Yesterday', 'AND amount Greater than or equal 1000']);
      // The name is already what is read, so no tooltip repeats it.
      expect(within(el).queryByTitle('amount')).toBeNull();
    });

    it.each([
      ['the bounds of a preset', { $between: ['{current_quarter_start}', '{current_quarter_end}'] }, 'Close date This quarter', 'Close date 本季度'],
      ['a date and a token', { $between: ['2026-07-01', '{today}'] }, 'Close date Between 2026-07-01 – Today', 'Close date 介于 2026-07-01 – 今天'],
      ['a token no preset names', { $gte: '{45_days_ago}' }, 'Close date Greater than or equal {45_days_ago}', 'Close date 大于或等于 {45_days_ago}'],
    ])('%s reads as it does in a window', async (_case, comparand, en, zh) => {
      const members = { runtimeFilter: { closed_on: comparand }, filterFields: [CLOSED_ON] };
      expect(conditions(await section(members))).toEqual([en]);
      cleanup();
      const el = await section(members, 'zh');
      await waitFor(() => expect(conditions(el)).toEqual([zh]));
    });

    it('an OR of labelled fields, and a filter that does not lower, which stays as served', async () => {
      const either = await section({ runtimeFilter: { $or: [{ closed_on: '{today}' }, { region: 'EMEA' }] }, filterFields: [CLOSED_ON] });
      expect(conditions(either)).toEqual(['Close date Equals Today', 'OR region Equals EMEA']);
      cleanup();
      const nested = { $not: { closed_on: '{today}' } };
      const served = await section({ runtimeFilter: nested, filterFields: [CLOSED_ON] });
      expect(within(served).getByTestId('answer-source-filter-served')).toHaveTextContent(JSON.stringify(nested));
    });

    it('an answer stored before the member existed keeps the machine names', async () => {
      const el = await section({ runtimeFilter: { closed_on: { $gte: '2026-07-01' }, region: 'EMEA' } });
      expect(conditions(el)).toEqual(['closed_on Greater than or equal 2026-07-01', 'AND region Equals EMEA']);
    });

    it('a reload keeps the labels: the stored copy lifts to itself again', () => {
      const stated = { ...BARE, runtimeFilter: { closed_on: '{today}' }, filterFields: [CLOSED_ON] };
      const stored = JSON.parse(JSON.stringify(detectAnswerSource(wrapped({ ...ANSWER, provenance: stated }))));
      expect(stored).toEqual(stated);
      expect(detectAnswerSource({ provenance: stored })).toEqual(stated);
    });

    it('an object query draws its date tokens in the same words, its fields by name as before', () => {
      renderTurn([
        toolPart('t1', 'query_records', wrapped({
          source: { object: 'crm_opportunity', filter: { closed_on: '{today}', stage: 'open' }, scope: 'all_records', line: 'Read the matching records' },
        })),
      ]);
      openBlock();
      expect(conditions(screen.getByTestId('answer-source-section'))).toEqual(['closed_on Equals Today', 'AND stage Equals open']);
    });
  });

  /**
   * objectstack#43955 — several operators in one condition are an AND of that
   * field's conditions, `$gte` with `$lte` is the range `$between` is, and a
   * member of an `$or` that is itself an AND is never read as more "or"s.
   */
  describe('objectstack#43955 — several operators in one condition', () => {
    const CLOSED_ON = { name: 'closed_on', label: 'Close date' };
    const rowsOf = (el: HTMLElement) => {
      const list = within(el).queryByTestId('answer-source-filter');
      return list && within(list).getAllByRole('listitem').map((li) => li.textContent);
    };
    const servedOf = (el: HTMLElement) => within(el).queryByTestId('answer-source-filter-served')?.textContent;
    /** The same filter under an object query, open, as its section. */
    const objectSection = async (filter: unknown, language: string) => {
      const source = { object: 'crm_opportunity', filter, scope: 'all_records', line: 'Read the matching records' };
      expect(ObjectQuerySourceSchema.safeParse(source).success).toBe(true);
      const { container } = render(
        <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
          <ChatbotEnhanced messages={[question, turn([toolPart('t1', 'query_records', wrapped({ source }))])]} />
        </I18nProvider>,
      );
      await waitFor(() => expect(container.querySelector('[data-testid="answer-source"] button')).not.toBeNull());
      fireEvent.click(container.querySelector('[data-testid="answer-source"] button')!);
      return screen.getByTestId('answer-source-section');
    };

    const QUARTER_TO_DATE = { $gte: '{quarter_start}', $lte: '{today}' };

    // `F` stands for the field: its label in a metric answer, its name in an object query.
    it.each([
      ['the bounds of no preset', { closed_on: QUARTER_TO_DATE }, ['F Between Start of this quarter – Today'], ['F 介于 本季度初 – 今天']],
      ['the bounds of a preset', { closed_on: { $gte: '{quarter_start}', $lte: '{quarter_end}' } }, ['F This quarter'], ['F 本季度']],
      ['a preset, spelled the long way and upper bound first', { closed_on: { $lte: '{current_month_end}', $gte: '{current_month_start}' } }, ['F This month'], ['F 本月']],
      ['one day', { closed_on: { $gte: '{today}', $lte: '{today}' } }, ['F Today'], ['F 今天']],
      ['month to date', { closed_on: { $gte: '{month_start}', $lte: '{today}' } }, ['F Between Start of this month – Today'], ['F 介于 本月初 – 今天']],
      ['year to date', { closed_on: { $gte: '{year_start}', $lte: '{today}' } }, ['F Between Start of this year – Today'], ['F 介于 今年年初 – 今天']],
      ['two dates', { closed_on: { $gte: '2026-07-01', $lte: '2026-09-30' } }, ['F Between 2026-07-01 – 2026-09-30'], ['F 介于 2026-07-01 – 2026-09-30']],
      [
        'an upper bound that is not included is two conditions, never a range or a preset',
        { closed_on: { $gte: '{quarter_start}', $lt: '{next_quarter_start}' } },
        ['F Greater than or equal Start of this quarter', 'AND F Less than Start of next quarter'],
        ['F 大于或等于 本季度初', '且 F 小于 下季度初'],
      ],
      [
        'the bounds of a preset with `$lt` are not that preset',
        { closed_on: { $gte: '{quarter_start}', $lt: '{quarter_end}' } },
        ['F Greater than or equal Start of this quarter', 'AND F Less than End of this quarter'],
        ['F 大于或等于 本季度初', '且 F 小于 本季度末'],
      ],
      [
        '`$gt` with `$lt`',
        { closed_on: { $gt: '{yesterday}', $lt: '{today}' } },
        ['F Greater than Yesterday', 'AND F Less than Today'],
        ['F 大于 昨天', '且 F 小于 今天'],
      ],
      [
        'three operators',
        { closed_on: { ...QUARTER_TO_DATE, $ne: '{yesterday}' } },
        ['F Between Start of this quarter – Today', 'AND F Does not equal Yesterday'],
        ['F 介于 本季度初 – 今天', '且 F 不等于 昨天'],
      ],
      [
        'beside another condition',
        { stage: 'open', closed_on: QUARTER_TO_DATE },
        ['stage Equals open', 'AND F Between Start of this quarter – Today'],
        ['stage 等于 open', '且 F 介于 本季度初 – 今天'],
      ],
      [
        'inside an `$or`, where the pair is one range',
        { $or: [{ closed_on: QUARTER_TO_DATE }, { stage: 'open' }] },
        ['F Between Start of this quarter – Today', 'OR stage Equals open'],
        ['F 介于 本季度初 – 今天', '或 stage 等于 open'],
      ],
      [
        'inside an `$and`',
        { $and: [{ closed_on: { $gt: '{yesterday}', $lt: '{today}' } }, { stage: 'open' }] },
        ['F Greater than Yesterday', 'AND F Less than Today', 'AND stage Equals open'],
        ['F 大于 昨天', '且 F 小于 今天', '且 stage 等于 open'],
      ],
      [
        'an `$or` of one member is that member',
        { $or: [{ closed_on: '{today}', stage: 'open' }] },
        ['F Equals Today', 'AND stage Equals open'],
        ['F 等于 今天', '且 stage 等于 open'],
      ],
    ])('%s', async (_case, filter, en, zh) => {
      for (const [language, rows] of [['en', en], ['zh', zh]] as const) {
        const metric = await section({ runtimeFilter: filter, filterFields: [CLOSED_ON] }, language);
        await waitFor(() => expect(rowsOf(metric)).toEqual(rows.map((row) => row.replace('F', 'Close date'))));
        cleanup();
        const object = await objectSection(filter, language);
        await waitFor(() => expect(rowsOf(object)).toEqual(rows.map((row) => row.replace('F', 'closed_on'))));
        cleanup();
      }
    });

    it.each([
      ['a member with two fields', { $or: [{ closed_on: '{today}', region: 'EMEA' }, { stage: 'open' }] }],
      ['a member with two operators that are no range', { $or: [{ closed_on: { $gt: '{yesterday}', $lt: '{today}' } }, { stage: 'open' }] }],
      ['a member with two fields of a related record', { $or: [{ account: { region: 'EMEA', tier: 'gold' } }, { stage: 'open' }] }],
      ['a member with no condition, which every record matches', { $or: [{}, { stage: 'open' }] }],
    ])('an `$or` whose rows would misstate it is shown as sent: %s', async (_case, filter) => {
      expect(servedOf(await section({ runtimeFilter: filter, filterFields: [CLOSED_ON] }))).toBe(JSON.stringify(filter));
      cleanup();
      expect(servedOf(await objectSection(filter, 'en'))).toBe(JSON.stringify(filter));
    });

    it.each([
      ['an operator the block has no words for', { closed_on: { ...QUARTER_TO_DATE, $regex: '^2026' } }],
      ['a bound that is another field', { closed_on: { $gte: { $field: 'opened_on' }, $lte: '{today}' } }],
      ['a `$not` around the pair', { $not: { closed_on: QUARTER_TO_DATE } }],
    ])('CONTROL: %s is shown as sent', async (_case, filter) => {
      expect(servedOf(await section({ runtimeFilter: filter, filterFields: [CLOSED_ON] }))).toBe(JSON.stringify(filter));
    });
  });

  /**
   * objectstack#44206 — a bound that is a fixed date token reads in the words
   * of `dashboard.filters.bound`, wherever a bound is drawn: a filter of either
   * kind of answer, `$between`, and a metric answer's date window.
   */
  describe('objectstack#44206 — a date token alone reads in words', () => {
    const CLOSED_ON = { name: 'closed_on', label: 'Close date' };
    const words = (el: HTMLElement) => within(el).getByRole('listitem').textContent;

    it.each([
      ['quarter to date', ['{quarter_start}', '{today}'], 'Start of this quarter – Today', '本季度初 – 今天'],
      ['month to date, spelled the long way', ['{current_month_start}', '{today}'], 'Start of this month – Today', '本月初 – 今天'],
      ['year to date', ['{year_start}', '{today}'], 'Start of this year – Today', '今年年初 – 今天'],
      ['tomorrow to the end of next week', ['{tomorrow}', '{next_week_end}'], 'Tomorrow – End of next week', '明天 – 下周最后一天'],
      ['from the start of last year until now', ['{last_year_start}', '{now}'], 'Start of last year – Now', '去年年初 – 现在'],
    ])('%s, as a date window and as `$between`', async (_case, bounds, en, zh) => {
      for (const [language, text] of [['en', `Close date Between ${en}`], ['zh', `Close date 介于 ${zh}`]] as const) {
        const asWindow = await section({ dateRanges: [{ ...CLOSED_ON, dateRange: bounds }] }, language);
        await waitFor(() => expect(words(within(asWindow).getByTestId('answer-source-date-ranges'))).toBe(text));
        cleanup();
        const asFilter = await section({ runtimeFilter: { closed_on: { $between: bounds } }, filterFields: [CLOSED_ON] }, language);
        await waitFor(() => expect(words(within(asFilter).getByTestId('answer-source-filter'))).toBe(text));
        cleanup();
      }
    });

    it.each(['{7_days_ago}', '{current_tomorrow}', '{current_iso_week}', '{fiscal_year_start}', '{constructor}', 'quarter_start'])(
      'CONTROL: %s is no fixed date token and stays as sent',
      async (value) => {
        const el = await section({ runtimeFilter: { closed_on: value }, filterFields: [CLOSED_ON] });
        expect(words(within(el).getByTestId('answer-source-filter'))).toBe(`Close date Equals ${value}`);
      },
    );

    it('with no locale provider, every fixed token reads in the `en` pack\'s words', () => {
      const { range, bound } = en.dashboard.filters as unknown as Record<'range' | 'bound', Record<string, string>>;
      for (const token of DATE_MACRO_TOKENS) {
        const source = { object: 'crm_opportunity', filter: { closed_on: `{${token}}` }, scope: 'all_records', line: 'Read the matching records' };
        renderTurn([toolPart('t1', 'query_records', wrapped({ source }))]);
        openBlock();
        const expected = range[token] ?? bound[token.replace(/^current_/, '')];
        expect(words(screen.getByTestId('answer-source-filter')), token).toBe(`closed_on Equals ${expected}`);
        cleanup();
      }
    });
  });
});
