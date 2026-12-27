/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#31868 — an answer turn draws the `source` block its data tools
 * answered, as one collapsed "How this was computed" block, and nothing else
 * of a tool payload reaches that face.
 *
 * The turns are built from wire parts through `uiMessageToChatMessage`, so the
 * lift (`detectAnswerSource`) and the draw are pinned together, the way a
 * streamed or reloaded conversation reaches the chat. The fixture is cloud
 * service-ai's `ResultSource` as `resultSourceBlock()` serves it.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx } from '@object-ui/react';
import { ChatbotEnhanced, type ChatbotProcessVisibility } from '../ChatbotEnhanced';
import { OBJECT_QUERY_SOURCE_TOOL_NAMES, ObjectQuerySourceSchema } from '@objectstack/spec/ai';
import { PLATFORM_TOOLS_BY_PACKAGE } from '@objectstack/spec/system';
import { detectAnswerSource, uiMessageToChatMessage } from '../mapMessages';

afterEach(cleanup);

/** A value that sits in the tool payload beside `source` and must never be drawn outside debug. */
const SENTINEL = 'PAYLOAD_SENTINEL_31868';

const SOURCE = {
  object: 'crm_opportunity',
  label: 'Opportunities',
  filter: { stage: 'open', amount: { $gt: 1000 }, is_won: false, account: { owner: 'u7' } },
  scope: 'visible_to_you',
  groupBy: ['owner', 'region'],
  aggregations: [{ function: 'sum', field: 'amount' }, { function: 'count' }],
  orderBy: [{ field: 'amount', order: 'desc' }],
  limit: 50,
  related: ['account.owner'],
  latestPer: { groupBy: 'owner', orderField: 'closed_at' },
  records: 7,
  line: 'Summed the amount of 7 open opportunities',
};

/** The members the contract requires beside `object`, for a block a test writes by hand. */
const REQUIRED = { scope: 'visible_to_you', line: 'Read the matching records' };

/** The service-ai wire form: the tool's JSON inside a `{ type: 'text', value }` wrapper. */
const wrapped = (body: unknown) => ({ type: 'text', value: JSON.stringify(body) });

const toolPart = (toolCallId: string, toolName: string, output: unknown) => ({
  type: `tool-${toolName}`,
  toolCallId,
  state: 'output-available',
  input: { objectName: 'crm_opportunity', note: SENTINEL },
  output,
});

const turn = (parts: unknown[]) =>
  uiMessageToChatMessage({ id: 'a1', role: 'assistant', parts: [...parts, { type: 'text', text: 'You have 7 open deals.' }] } as never);

const question = { id: 'u1', role: 'user' as const, content: 'How much is in my open pipeline?' };

function renderTurn(parts: unknown[], processVisibility?: ChatbotProcessVisibility) {
  return render(
    <ChatbotEnhanced messages={[question, turn(parts)]} processVisibility={processVisibility} />,
  );
}

const withSource = () =>
  toolPart('t1', 'aggregate_data', wrapped({ rows: [{ owner: SENTINEL, amount: 1 }], source: SOURCE }));

const openBlock = () => fireEvent.click(screen.getByRole('button', { name: 'How this was computed' }));

describe('objectstack#31868 — detectAnswerSource lifts the source block alone', () => {
  it('peels the text wrapper and keeps only the members the contract declares', () => {
    const lifted = detectAnswerSource(wrapped({ rows: [SENTINEL], source: { ...SOURCE, secret: SENTINEL } }));
    // The whole parsed block: the message cache stores this copy and lifts it
    // again on reload, so a member the block does not draw is kept too.
    expect(lifted).toEqual(SOURCE);
    expect(JSON.stringify(lifted)).not.toContain(SENTINEL);
  });

  it('a result with no source, or a source without its object, lifts nothing', () => {
    expect(detectAnswerSource(wrapped({ rows: [] }))).toBeUndefined();
    expect(detectAnswerSource(wrapped({ source: { ...SOURCE, object: undefined } }))).toBeUndefined();
    expect(detectAnswerSource('plain text answer')).toBeUndefined();
  });

  it('a declared member that is not its shape drops the whole block', () => {
    expect(detectAnswerSource(wrapped({ source: { ...SOURCE, aggregations: 'sum(amount)' } }))).toBeUndefined();
    expect(detectAnswerSource(wrapped({ source: { ...SOURCE, groupBy: [{ field: 'owner' }] } }))).toBeUndefined();
    expect(detectAnswerSource(wrapped({ source: { ...SOURCE, records: [{ id: 'r1' }] } }))).toBeUndefined();
    expect(detectAnswerSource(wrapped({ source: { ...SOURCE, records: -1 } }))).toBeUndefined();
    expect(detectAnswerSource(wrapped({ source: { ...SOURCE, filter: 'stage = open' } }))).toBeUndefined();
    expect(detectAnswerSource(wrapped({ source: { ...SOURCE, filter: [['stage', '=', 'open']] } }))).toBeUndefined();
  });
});

describe('objectstack#31868 — the "How this was computed" block', () => {
  it('draws collapsed by default: the trigger only, none of its parts', () => {
    renderTurn([withSource()]);
    const block = screen.getByTestId('answer-source');
    expect(within(block).getByRole('button', { name: 'How this was computed' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByTestId('answer-source-section')).toBeNull();
  });

  it('expanding it shows the object, filter, grouping, aggregations, record count and scope', () => {
    renderTurn([withSource()]);
    openBlock();
    const section = screen.getByTestId('answer-source-section');
    expect(section).toHaveTextContent('Opportunities');

    const rows = within(screen.getByTestId('answer-source-filter')).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'stage Equals open',
      'AND amount Greater than 1000',
      'AND is_won Equals False',
      // A condition on a lookup's record reads under the dotted path.
      'AND account.owner Equals u7',
    ]);

    expect(section).toHaveTextContent('Grouped byowner, region');
    expect(section).toHaveTextContent('Sum amount');
    expect(section).toHaveTextContent('Count');
    expect(screen.getByTestId('answer-source-records')).toHaveTextContent(/^7$/);
    expect(screen.getByTestId('answer-source-scope')).toHaveTextContent('Only records visible to you');
    // Left out on purpose: the order, the limit, the related paths, the
    // latest-per cut and the model-facing line.
    expect(section).not.toHaveTextContent('desc');
    expect(section).not.toHaveTextContent('50');
    expect(section).not.toHaveTextContent('closed_at');
    expect(section).not.toHaveTextContent('Summed the amount');
  });

  it('a filter that does not lower to flat rows is drawn as served, and an unknown count draws no row', () => {
    const nested = { $or: [{ stage: 'open' }, { $and: [{ amount: { $gt: 1 } }] }] };
    renderTurn([toolPart('t1', 'query_records', wrapped({ source: { ...REQUIRED, object: 'crm_opportunity', filter: nested } }))]);
    openBlock();
    expect(screen.queryByTestId('answer-source-filter')).toBeNull();
    expect(screen.getByTestId('answer-source-filter-served')).toHaveTextContent(JSON.stringify(nested));
    expect(screen.queryByTestId('answer-source-records')).toBeNull();
  });

  it('an OR group draws its rows joined by OR, and no filter reads All records', () => {
    renderTurn([
      toolPart('t1', 'query_records', wrapped({ source: { ...REQUIRED, object: 'a', filter: { $or: [{ stage: 'open' }, { stage: 'won' }] } } })),
      toolPart('t2', 'query_records', wrapped({ source: { ...REQUIRED, object: 'b' } })),
    ]);
    openBlock();
    const [first, second] = screen.getAllByTestId('answer-source-section');
    expect(within(first).getAllByRole('listitem').map((r) => r.textContent)).toEqual([
      'stage Equals open',
      'OR stage Equals won',
    ]);
    expect(second).toHaveTextContent('All records');
    // One block for the turn, one section per tool that answered a source.
    expect(screen.getAllByTestId('answer-source')).toHaveLength(1);
  });

  it('a turn whose tools answered no source draws no block', () => {
    renderTurn([toolPart('t1', 'query_records', wrapped({ rows: [{ name: 'Deal 1' }] }))]);
    expect(screen.queryByTestId('answer-source')).toBeNull();
    expect(screen.queryByRole('button', { name: 'How this was computed' })).toBeNull();
  });

  it.each<ChatbotProcessVisibility>(['summary', 'hidden'])(
    'in %s mode the block is drawn, and nothing else of the payload is',
    (mode) => {
      renderTurn([withSource()], mode);
      openBlock();
      expect(screen.getByTestId('answer-source-section')).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(SENTINEL);
    },
  );

  it('debug mode keeps its tool card with its raw payload, and draws the block too', () => {
    renderTurn([withSource()], 'debug');
    expect(screen.getByTestId('answer-source')).toBeInTheDocument();
    // The debug card is the developer surface it was: its raw parameters and result.
    fireEvent.click(screen.getByRole('button', { name: /aggregate_data/ }));
    expect(screen.getByText('Parameters')).toBeInTheDocument();
    expect(screen.getByText('Result')).toBeInTheDocument();
  });

  it('reads the shipped zh pack', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ChatbotEnhanced messages={[question, turn([withSource()])]} />
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '计算方式' }));
    expect(screen.getByTestId('answer-source-section')).toHaveTextContent('记录7');
    expect(screen.getByTestId('answer-source-scope')).toHaveTextContent('仅包含你可见的记录');
  });
});

describe('objectstack#33824 — the access line follows scope: all_records draws none', () => {
  /** SOURCE as a producer answers it when getReadFilter answered undefined for the caller. */
  const ALL_RECORDS = { ...SOURCE, scope: 'all_records' };
  const allRecordsTurn = () =>
    toolPart('t1', 'aggregate_data', wrapped({ rows: [{ owner: 'u1', amount: 1 }], source: ALL_RECORDS }));

  it('a block whose scope is all_records is on contract and lifts whole', () => {
    expect(ObjectQuerySourceSchema.safeParse(ALL_RECORDS).success).toBe(true);
    expect(detectAnswerSource(wrapped({ rows: [], source: ALL_RECORDS }))).toEqual(ALL_RECORDS);
  });

  it('all_records draws the block and its rows, and no access line', () => {
    renderTurn([allRecordsTurn()]);
    openBlock();
    expect(screen.getByTestId('answer-source-section')).toHaveTextContent('Opportunities');
    expect(screen.getByTestId('answer-source-records')).toHaveTextContent(/^7$/);
    expect(screen.queryByTestId('answer-source-scope')).toBeNull();
    expect(screen.getByTestId('answer-source')).not.toHaveTextContent('Only records visible to you');
  });

  it('visible_to_you still draws its access line', () => {
    renderTurn([withSource()]);
    openBlock();
    expect(screen.getByTestId('answer-source-scope')).toHaveTextContent('Only records visible to you');
  });

  it('the shipped zh pack draws no access line for all_records', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ChatbotEnhanced messages={[question, turn([allRecordsTurn()])]} />
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '计算方式' }));
    expect(screen.getByTestId('answer-source-section')).toHaveTextContent('记录7');
    expect(screen.queryByTestId('answer-source-scope')).toBeNull();
    expect(screen.getByTestId('answer-source')).not.toHaveTextContent('仅包含你可见的记录');
  });
});

describe('the source block is read through the published contract (ObjectQuerySourceSchema)', () => {
  /** A block the schema refuses; each one is otherwise SOURCE, which the schema accepts. */
  const offContract: Array<[string, Record<string, unknown>]> = [
    ['an orderBy direction outside asc | desc', { ...SOURCE, orderBy: [{ field: 'amount', order: 'ASC' }] }],
    ['an aggregation function the query dialect does not name', { ...SOURCE, aggregations: [{ function: 'median', field: 'amount' }] }],
    ['a scope outside visible_to_you | all_records', { ...SOURCE, scope: 'everyone' }],
    ['no scope', { ...SOURCE, scope: undefined }],
    ['no line', { ...SOURCE, line: undefined }],
  ];

  it('the fixture block is one the schema accepts', () => {
    expect(ObjectQuerySourceSchema.safeParse(SOURCE).success).toBe(true);
  });

  it.each(offContract)('a block with %s lifts nothing', (_, source) => {
    expect(ObjectQuerySourceSchema.safeParse(source).success).toBe(false);
    expect(detectAnswerSource(wrapped({ rows: [], source }))).toBeUndefined();
  });

  it.each(offContract)('a turn whose block has %s draws the answer and no source block', (_, source) => {
    renderTurn([toolPart('t1', 'aggregate_data', wrapped({ rows: [{ owner: 'u1', amount: 1 }], source }))]);
    expect(screen.getByText('You have 7 open deals.')).toBeInTheDocument();
    expect(screen.queryByTestId('answer-source')).toBeNull();
    expect(screen.queryByRole('button', { name: 'How this was computed' })).toBeNull();
  });

  it('every tool the contract says answers a source block is a service-ai platform tool', () => {
    const serviceAi = PLATFORM_TOOLS_BY_PACKAGE['service-ai'];
    expect(serviceAi).toBeDefined();
    for (const name of OBJECT_QUERY_SOURCE_TOOL_NAMES) expect(serviceAi).toContain(name);
  });
});

describe('objectstack#39751 — a reference comparand reads as its record`s name', () => {
  /** `crm_opportunity.account` → `crm_account`; `owner` is a `user` field, whose target the type fixes. */
  const SCHEMAS: Record<string, unknown> = {
    crm_opportunity: {
      name: 'crm_opportunity',
      fields: {
        account: { type: 'lookup', reference: 'crm_account' },
        partners: { type: 'lookup', reference: 'crm_account', multiple: true },
        owner: { type: 'user' },
        stage: { type: 'text' },
      },
    },
    crm_account: {
      name: 'crm_account',
      nameField: 'name',
      fields: { name: { type: 'text' }, owner: { type: 'user' } },
    },
    sys_user: { name: 'sys_user', nameField: 'name', fields: { name: { type: 'text' } } },
  };
  const RECORDS: Record<string, Array<Record<string, unknown>>> = {
    crm_account: [{ id: 'A8klYHlRkGZOrvGD', name: 'Acme Corp' }, { id: 'B2', name: 'Globex' }],
    sys_user: [{ id: 'u7', name: 'Ada Lovelace' }],
  };
  /** Every `find` the block made, as `object` and the ids it asked for. */
  let finds: Array<[string, unknown]> = [];
  /** The viewer's adapter: `find` answers only the records the viewer may read, as the server does. */
  const adapter = {
    getObjectSchema: async (object: string) => SCHEMAS[object] ?? null,
    find: async (object: string, params?: { $filter?: { id?: { $in?: string[] } } }) => {
      const ids = params?.$filter?.id?.$in ?? [];
      finds.push([object, ids]);
      return { data: (RECORDS[object] ?? []).filter((r) => ids.includes(String(r.id))) };
    },
  };

  const lookupTurn = (filter: Record<string, unknown>) =>
    toolPart('t1', 'aggregate_data', wrapped({ rows: [], source: { ...REQUIRED, object: 'crm_opportunity', filter } }));

  function renderWithAdapter(filter: Record<string, unknown>, withAdapter = true) {
    finds = [];
    const ui = <ChatbotEnhanced messages={[question, turn([lookupTurn(filter)])]} />;
    render(withAdapter ? <AdapterCtx.Provider value={adapter as never}>{ui}</AdapterCtx.Provider> : ui);
    openBlock();
    return () => within(screen.getByTestId('answer-source-filter')).getAllByRole('listitem').map((r) => r.textContent);
  }

  it('names the record a lookup equals, the id on its tooltip', async () => {
    const rows = renderWithAdapter({ account: 'A8klYHlRkGZOrvGD', stage: 'open' });
    await waitFor(() => expect(rows()).toEqual(['account Equals Acme Corp', 'AND stage Equals open']));
    expect(screen.getByTestId('answer-source-filter-record')).toHaveAttribute('title', 'A8klYHlRkGZOrvGD');
  });

  it('names a user field`s record, whose target its type fixes', async () => {
    const rows = renderWithAdapter({ owner: 'u7' });
    await waitFor(() => expect(rows()).toEqual(['owner Equals Ada Lovelace']));
  });

  it('reads each referenced object once, every id in one `find`', async () => {
    const rows = renderWithAdapter({ account: { $in: ['A8klYHlRkGZOrvGD', 'B2'] }, owner: 'u7' });
    await waitFor(() => expect(rows()).toEqual(['account In Acme Corp, Globex', 'AND owner Equals Ada Lovelace']));
    expect(finds.map(([object]) => object).sort()).toEqual(['crm_account', 'sys_user']);
    expect(finds.find(([object]) => object === 'crm_account')?.[1]).toEqual(['A8klYHlRkGZOrvGD', 'B2']);
  });

  it('names a record under a dotted reference path', async () => {
    const dotted = renderWithAdapter({ account: { owner: 'u7' } });
    await waitFor(() => expect(dotted()).toEqual(['account.owner Equals Ada Lovelace']));
  });

  it('objectstack#45369 — a contains on a lookup that stores several records names the record; on one that stores one it is text', async () => {
    const rows = renderWithAdapter({ partners: { $contains: 'B2' }, account: { $contains: 'A8klYHlRkGZOrvGD' } });
    await waitFor(() => expect(rows()).toEqual(['partners Contains Globex', 'AND account Contains A8klYHlRkGZOrvGD']));
    expect(screen.getByTestId('answer-source-filter-record')).toHaveAttribute('title', 'B2');
    expect(finds).toEqual([['crm_account', ['B2']]]);
  });

  it('a record the viewer cannot read keeps its id', async () => {
    const rows = renderWithAdapter({ account: { $in: ['A8klYHlRkGZOrvGD', 'HIDDEN1'] } });
    await waitFor(() => expect(rows()).toEqual(['account In Acme Corp, HIDDEN1']));
    expect(screen.getAllByTestId('answer-source-filter-record')).toHaveLength(1);
  });

  it('a field that is no reference, or a host with no adapter, reads the value as served', async () => {
    const rows = renderWithAdapter({ stage: 'B2' });
    // Give any read the chance to land before reading the face.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rows()).toEqual(['stage Equals B2']);
    expect(finds).toEqual([]);
    cleanup();
    const bare = renderWithAdapter({ account: 'A8klYHlRkGZOrvGD' }, false);
    expect(bare()).toEqual(['account Equals A8klYHlRkGZOrvGD']);
    expect(screen.queryByTestId('answer-source-filter-record')).toBeNull();
  });
});

describe('an object query`s fields and select values read by their labels', () => {
  const SCHEMAS: Record<string, unknown> = {
    crm_opportunity: {
      name: 'crm_opportunity',
      fields: {
        stage: {
          type: 'select',
          label: 'Stage',
          options: [
            { value: 'proposal', label: 'Proposal' },
            { value: 'closed_won', label: 'Closed Won' },
          ],
        },
        channels: {
          type: 'multiselect',
          label: 'Channels',
          options: [
            { value: 'web', label: 'Website' },
            { value: 'phone', label: 'Phone call' },
          ],
        },
        notes: { type: 'text', label: 'Notes' },
        amount: { type: 'currency', label: 'Amount' },
        account: { type: 'lookup', label: 'Account', reference: 'crm_account' },
      },
    },
    crm_account: {
      name: 'crm_account',
      fields: { industry: { type: 'select', label: 'Industry', options: [{ value: 'tech', label: 'Technology' }] } },
    },
  };
  const adapter = { getObjectSchema: async (object: string) => SCHEMAS[object] ?? null };
  const labelled = {
    ...REQUIRED,
    object: 'crm_opportunity',
    filter: { stage: { $in: ['proposal', 'closed_won'] }, amount: { $gt: 1000 }, account: { industry: 'tech' } },
    groupBy: ['stage'],
    aggregations: [{ function: 'sum', field: 'amount' }],
  };

  const chat = (source: Record<string, unknown>, host: unknown = adapter) => (
    <AdapterCtx.Provider value={host as never}>
      <ChatbotEnhanced messages={[question, turn([toolPart('t1', 'aggregate_data', wrapped({ rows: [], source }))])]} />
    </AdapterCtx.Provider>
  );
  const rows = () =>
    within(screen.getByTestId('answer-source-filter')).getAllByRole('listitem').map((r) => r.textContent);

  it('names the filter, the grouping and the aggregated field, the machine names on their tooltips', async () => {
    render(chat(labelled));
    openBlock();
    await waitFor(() =>
      expect(rows()).toEqual([
        'Stage In Proposal, Closed Won',
        'AND Amount Greater than 1000',
        'AND Account.Industry Equals Technology',
      ]),
    );
    const section = screen.getByTestId('answer-source-section');
    expect(section).toHaveTextContent('Grouped byStage');
    expect(section).toHaveTextContent('Sum Amount');
    expect(within(section).getByText('Account.Industry')).toHaveAttribute('title', 'account.industry');
    expect(screen.getAllByTestId('answer-source-filter-option').map((v) => v.getAttribute('title'))).toEqual([
      'proposal',
      'closed_won',
      'tech',
    ]);
  });

  it('a part no definition names keeps its machine name', async () => {
    render(chat({ ...labelled, filter: { stage: { $in: ['proposal', 'retired'] }, secret: 'x' }, groupBy: ['secret'] }));
    openBlock();
    await waitFor(() => expect(rows()).toEqual(['Stage In Proposal, retired', 'AND secret Equals x']));
    expect(screen.getByTestId('answer-source-section')).toHaveTextContent('Grouped bysecret');
  });

  it('a text fragment is no stored value, so it is not read as an option', async () => {
    render(chat({ ...labelled, filter: { stage: { $contains: 'proposal' } } }));
    openBlock();
    await waitFor(() => expect(rows()).toEqual(['Stage Contains proposal']));
  });

  it('objectstack#45369 — a contains on a multi-select reads by the option`s label, on a text field as sent', async () => {
    const filter = {
      $and: [{ channels: { $contains: 'web' } }, { channels: { $notContains: 'phone' } }, { notes: { $contains: 'web' } }],
    };
    render(chat({ ...labelled, filter }));
    openBlock();
    await waitFor(() =>
      expect(rows()).toEqual([
        'Channels Contains Website',
        'AND Channels Does not contain Phone call',
        'AND Notes Contains web',
      ]),
    );
    expect(screen.getAllByTestId('answer-source-filter-option').map((v) => v.title)).toEqual(['web', 'phone']);
    cleanup();

    const zh = {
      crm: {
        fields: { crm_opportunity: { channels: '渠道', notes: '备注' } },
        fieldOptions: { crm_opportunity: { channels: { web: '官网', phone: '电话' } } },
      },
    };
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false, resources: { zh } }}>
        {chat({ ...labelled, filter, groupBy: ['channels', 'notes'] })}
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '计算方式' }));
    await waitFor(() => expect(rows()).toEqual(['渠道 包含 官网', '且 渠道 不包含 电话', '且 备注 包含 web']));
    expect(screen.getByTestId('answer-source-section')).toHaveTextContent('分组依据渠道、备注');
  });

  it('a definition the viewer is refused leaves the machine names', async () => {
    const getObjectSchema = vi.fn(async () => Promise.reject(new Error('403')));
    render(chat(labelled, { getObjectSchema }));
    openBlock();
    await waitFor(() => expect(getObjectSchema).toHaveBeenCalled());
    expect(rows()[0]).toBe('stage In proposal, closed_won');
  });

  it('reads the app`s translations in the display language', async () => {
    const zh = {
      crm: {
        fields: { crm_opportunity: { stage: '阶段', amount: '金额' } },
        fieldOptions: { crm_opportunity: { stage: { proposal: '提案', closed_won: '成交' } } },
      },
    };
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false, resources: { zh } }}>
        {chat({ ...labelled, filter: { stage: { $in: ['proposal', 'closed_won'] } } })}
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '计算方式' }));
    await waitFor(() => expect(rows()).toEqual(['阶段 属于 提案、成交']));
    const section = screen.getByTestId('answer-source-section');
    expect(section).toHaveTextContent('分组依据阶段');
    expect(section).toHaveTextContent('求和 金额');
  });
});

describe('objectstack#33752 — an answer that fell back from a metric says so', () => {
  const sourceTurn = (toolCallId: string, source: Record<string, unknown>) =>
    toolPart(toolCallId, 'aggregate_data', wrapped({ rows: [], source }));
  // The producer's own line says it in words too; the block must not read them.
  const LINE = 'Source: Opportunities · sum(amount) (non-metric reading)';

  it('draws the label when the source carries the marker', () => {
    renderTurn([sourceTurn('t1', { ...SOURCE, line: LINE, nonMetricReading: true })]);
    openBlock();
    expect(screen.getByTestId('answer-source-non-metric')).toHaveTextContent(/^Non-metric reading$/);
  });

  it('CONTROL: a source without the marker draws no label, whatever its line says', () => {
    renderTurn([sourceTurn('t1', { ...SOURCE, line: LINE })]);
    openBlock();
    expect(screen.getByTestId('answer-source-section')).toHaveTextContent('Opportunities');
    expect(screen.queryByTestId('answer-source-non-metric')).toBeNull();
    expect(screen.queryByText(/non-metric reading/i)).toBeNull();
  });

  it('labels only the fallback section when the turn also made a plain read', () => {
    renderTurn([
      sourceTurn('t1', { ...REQUIRED, object: 'crm_account' }),
      sourceTurn('t2', { ...SOURCE, nonMetricReading: true }),
    ]);
    openBlock();
    const [plain, fallback] = screen.getAllByTestId('answer-source-section');
    expect(within(plain).queryByTestId('answer-source-non-metric')).toBeNull();
    expect(within(fallback).getByTestId('answer-source-non-metric')).toBeInTheDocument();
  });

  it('reads in Chinese as the producer words it', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ChatbotEnhanced messages={[question, turn([sourceTurn('t1', { ...SOURCE, nonMetricReading: true })])]} />
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '计算方式' }));
    expect(screen.getByTestId('answer-source-non-metric')).toHaveTextContent(/^非指标口径$/);
  });
});
