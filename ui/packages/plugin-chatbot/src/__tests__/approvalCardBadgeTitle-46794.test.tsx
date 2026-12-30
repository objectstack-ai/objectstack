/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46794 — an AI approval card says one thing about its decision,
 * and names its action in the reader's language.
 *
 * - The header badge and the line under it are read from one decision, for a
 *   press in this session and for a card restored from a saved conversation.
 *   The badge used to stay 「待确认」 whatever the line said.
 * - Once the tool part itself has an answer, the part is the later word: the
 *   badge follows it, and the earlier decision is not drawn beside it.
 * - The title of a tool made from an action is the action's own label, the one
 *   the AI Approvals inbox shows, and the label of the object it is on, so two
 *   "Close" cards differ; with no label known it stays as it was.
 * - After an approved run, the card and the inbox say the action's own success
 *   sentence where the server sends one, and else their own words.
 *
 * The hook, the card and the inbox run through their real doors in Chinese.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { actionToolName } from '@objectstack/spec/ai';
import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';
import { AdapterCtx, useActionTextLocalizer, type ContextAdapter } from '@object-ui/react';
import { AiPendingActionsInbox } from '../AiPendingActionsInbox';
import { ChatbotEnhanced, type ChatbotEnhancedMessage, type ToolDecisionState } from '../ChatbotEnhanced';
import { uiMessagesToChatMessages } from '../mapMessages';
import { useHitlInChat } from '../useHitlInChat';

const RENAME = 'action_sys_organization__rename_organization';
/** What the badge reads while nobody has decided. */
const WAITING = '待确认';

/** A tool call that waits for a person's confirmation. */
const waitingPart = (toolName: string, id = '1', extra: Record<string, unknown> = {}) => ({
  type: `tool-${toolName}`,
  toolCallId: `c${id}`,
  state: 'output-available',
  input: { name: 'ACME' },
  output: { type: 'text', value: JSON.stringify({ status: 'pending_confirmation', pendingId: `pa_${id}`, ...extra }) },
});

/** One assistant turn with these tool parts. */
const turnOf = (...parts: object[]) => uiMessagesToChatMessages([{ id: 'a1', role: 'assistant', parts }]);

const waitingCall = (toolName = RENAME, extra: Record<string, unknown> = {}) => turnOf(waitingPart(toolName, '1', extra));

/** The chat as the console wires it: the hook's decisions drive the card. */
function Chat({ messages }: { messages: ChatbotEnhancedMessage[] }) {
  const hitl = useHitlInChat({ messages });
  return (
    <ChatbotEnhanced
      messages={messages}
      onSendMessage={vi.fn()}
      onToolApprove={hitl.decide}
      toolDecisions={hitl.decisions}
      toolApproveLabel="APPROVE"
      toolDenyLabel="DENY"
      toolDenyReason="名称不对"
    />
  );
}

/** The app's own translations, as the console loads them beside the built-in pack. */
function AppBundle({ bundle, children }: { bundle?: object; children: React.ReactNode }) {
  const { i18n } = useObjectTranslation();
  const [ready, setReady] = React.useState(!bundle);
  React.useEffect(() => {
    if (!bundle) return;
    i18n.addResourceBundle(i18n.language, 'translation', { app: bundle }, true, true);
    setReady(true);
  }, [bundle, i18n]);
  return ready ? <>{children}</> : null;
}

function renderZh(
  ui: React.ReactElement,
  {
    bundle,
    getObjectSchema,
    language = 'zh-CN',
  }: { bundle?: object; getObjectSchema?: (name: string) => Promise<unknown>; language?: string } = {},
) {
  return render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <AdapterCtx.Provider value={(getObjectSchema ? { getObjectSchema } : null) as ContextAdapter | null}>
        <AppBundle bundle={bundle}>{ui}</AppBundle>
      </AdapterCtx.Provider>
    </I18nProvider>,
  );
}

const reply = (status: number, body: unknown) =>
  ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body }) as Response;

/** The row read answers `row` (404 without one); a decision answers `decision`, or never. */
function stubServer({ row, decision }: { row?: Record<string, unknown>; decision?: () => Promise<Response> | Response }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return decision ? decision() : new Promise<Response>(() => {});
      return row ? reply(200, { success: true, data: { id: 'pa_1', ...row } }) : reply(404, {});
    }),
  );
}

/** The card's header: the collapsible trigger, which holds the title and the badge. */
const header = () => {
  const trigger = document.querySelector('button[aria-expanded]');
  if (!trigger) throw new Error('no tool card header');
  return trigger as HTMLElement;
};
const badge = () => header().querySelector('.rounded-full')?.textContent;
const title = () => header().querySelector('.font-medium')?.textContent;
/** The titles of every card on the page, in order. */
const titles = () =>
  [...document.querySelectorAll('button[aria-expanded] .font-medium.text-sm')].map((node) => node.textContent);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Case {
  name: string;
  /** What the server answers a press, or what a restored card's row says. */
  press?: { button: 'APPROVE' | 'DENY'; answer?: () => Response };
  row?: Record<string, unknown>;
  badge: string;
  line: string;
}

const SPENT = {
  success: false,
  error: { code: 'VALIDATION_FAILED', message: '名称已被占用。', details: { pendingAction: { id: 'pa_1', status: 'failed' } } },
};

/** Every state a decision has, with the badge and the line it reads. */
const CASES: Case[] = [
  { name: 'an approve in flight', press: { button: 'APPROVE' }, badge: '处理中…', line: '正在提交“通过”…' },
  { name: 'a reject in flight', press: { button: 'DENY' }, badge: '处理中…', line: '正在提交“拒绝”…' },
  {
    name: 'approved and executed',
    press: { button: 'APPROVE', answer: () => reply(200, { status: 'executed', result: { ok: true } }) },
    badge: '已执行',
    line: '已通过，操作已执行。',
  },
  {
    name: 'approved, held for another person',
    press: { button: 'APPROVE', answer: () => reply(200, { status: 'held' }) },
    badge: '审批中',
    line: '审批中',
  },
  {
    name: 'rejected',
    press: { button: 'DENY', answer: () => reply(200, { status: 'rejected', id: 'pa_1' }) },
    badge: '已拒绝',
    line: '已拒绝：名称不对',
  },
  {
    name: 'approved, and the run failed',
    press: { button: 'APPROVE', answer: () => reply(422, SPENT) },
    badge: '出错',
    line: '名称已被占用。',
  },
  {
    name: 'expired before the press reached it',
    press: {
      button: 'APPROVE',
      answer: () => reply(409, { error: { code: 'CONFLICT', message: 'x', details: { reason: 'pending_action_lapsed' } } }),
    },
    badge: '已过期',
    line: '已过期 · 没有在期限内处理，或发起人已失去访问权限。',
  },
  {
    name: 'a press the server refused',
    press: { button: 'APPROVE', answer: () => reply(502, {}) },
    badge: '出错',
    line: '“通过”提交失败：HTTP 502',
  },
  {
    name: 'an answer with a status the card does not know',
    press: { button: 'APPROVE', answer: () => reply(200, { status: 'parked' }) },
    badge: '出错',
    line: '服务器返回了意外的状态：parked。再次决定前，请先核对该事项。',
  },
  { name: 'restored: approved, no outcome yet', row: { status: 'approved' }, badge: '处理中…', line: '正在提交“通过”…' },
  { name: 'restored: executed', row: { status: 'executed', result: '{}' }, badge: '已执行', line: '已通过，操作已执行。' },
  { name: 'restored: held', row: { status: 'held' }, badge: '审批中', line: '审批中' },
  {
    name: 'restored: rejected by a person',
    row: { status: 'rejected', decided_by: 'u2', rejection_reason: '先别改' },
    badge: '已拒绝',
    line: '已拒绝：先别改',
  },
  { name: 'restored: failed', row: { status: 'failed' }, badge: '出错', line: '操作已通过，但执行失败。' },
  {
    name: 'restored: expired',
    row: { status: 'rejected', rejection_reason: 'lapsed' },
    badge: '已过期',
    line: '已过期 · 没有在期限内处理，或发起人已失去访问权限。',
  },
];

/** The cards that share the generic approval strip. */
const CARDS: Array<[string, () => ChatbotEnhancedMessage[]]> = [
  ['an action', () => waitingCall()],
  [
    'the sample-data cleanup',
    () =>
      waitingCall('clear_sample_data', {
        sampleDataCleanup: { tables: [{ objectName: 'crm_lead', label: '线索', count: 3 }], total: 3, edited: 0, absent: 0 },
      }),
  ],
  [
    'the package removal',
    () =>
      waitingCall('delete_package', {
        packageRemoval: {
          packageId: 'com.acme.crm',
          label: 'CRM',
          objects: [],
          items: { flow: 1 },
          totalRows: 0,
          uncountedObjects: 0,
          data: 'dropped',
          recycleBin: false,
        },
      }),
  ],
];

describe('the badge of an approval card reads the decision its line reads (objectstack#46794)', () => {
  it.each(CASES)('$name', async ({ press, row, badge: expectedBadge, line }) => {
    stubServer({ row, decision: press?.answer });
    renderZh(<Chat messages={waitingCall()} />);
    if (press) {
      // CONTROL: before the press the card waits, and its badge says so.
      expect(badge()).toBe(WAITING);
      fireEvent.click(screen.getByText(press.button));
    }

    await waitFor(() => expect(screen.getByTestId('tool-decision')).toHaveTextContent(line));
    expect(badge()).toBe(expectedBadge);
    // The line's own mark is part of what it says: OK is for a run that is done.
    expect(screen.getByTestId('tool-decision').textContent?.startsWith('OK')).toBe(expectedBadge === '已执行');
  });

  it.each(CARDS)('%s follows the decision too', async (_name, card) => {
    stubServer({ row: { status: 'executed', result: '{}' } });
    renderZh(<Chat messages={card()} />);
    await waitFor(() => expect(screen.getByTestId('tool-decision')).toHaveTextContent('已通过，操作已执行。'));
    expect(badge()).toBe('已执行');
  });

  it('still waits, with its buttons, while the row is undecided', async () => {
    stubServer({ row: { status: 'pending' } });
    renderZh(<Chat messages={waitingCall()} />);
    await act(async () => {});
    expect(badge()).toBe(WAITING);
    expect(screen.getByText('APPROVE')).toBeInTheDocument();
  });
});

describe('the part’s own answer is later than the decision on it', () => {
  const EXECUTED: ToolDecisionState = { state: 'success', decision: 'approved', sentence: { say: 'executed' } };
  const answered = (part: Partial<NonNullable<ChatbotEnhancedMessage['toolInvocations']>[number]>) => [
    { id: 'a1', role: 'assistant' as const, content: '', toolInvocations: [{ toolCallId: 'c1', toolName: RENAME, pendingActionId: 'pa_1', ...part }] },
  ];

  it.each([
    ['a result', { state: 'output-available', result: { ok: true } }, EXECUTED, '已完成'],
    ['an error', { state: 'output-error', errorText: '名称已被占用。' }, EXECUTED, '出错'],
    ['a result, after a hold', { state: 'output-available', result: { ok: true } }, { state: 'held' }, '已完成'],
  ] as const)('%s: the badge is the part’s, and the decision line is gone', (_name, part, decision, expected) => {
    renderZh(
      <ChatbotEnhanced messages={answered(part)} onSendMessage={vi.fn()} onToolApprove={vi.fn()} toolDecisions={{ c1: decision }} />,
    );
    expect(badge()).toBe(expected);
    expect(screen.queryByTestId('tool-decision')).not.toBeInTheDocument();
  });

  it('a part with no answer yet keeps the decision’s word', () => {
    renderZh(
      <ChatbotEnhanced
        messages={answered({ state: 'approval-responded' })}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        toolDecisions={{ c1: EXECUTED }}
      />,
    );
    expect(badge()).toBe('已执行');
    // Such a card starts closed; opened, its line says the same.
    fireEvent.click(header());
    expect(screen.getByTestId('tool-decision')).toBeInTheDocument();
  });
});

describe('the title of a tool made from an action is the action’s own label', () => {
  const BUNDLE = {
    objects: {
      sys_organization: { label: '组织', _actions: { rename_organization: { label: '重命名组织' } } },
      // The app translates this action and not the object it is on.
      crm_quote: { _actions: { close: { label: '关闭' } } },
    },
    globalActions: { rebuild_index: { label: '重建索引' } },
  };
  type Label = string | Record<string, string>;
  /** The object definitions the server serves; asking for any other fails. */
  const served = (defs: Record<string, { label?: Label; actions: Array<{ name: string; label?: Label }> }>) =>
    vi.fn(async (name: string) => {
      if (!defs[name]) throw new Error(`no object ${name}`);
      return { name, ...defs[name] };
    });
  const closeOn = (label?: Label) => ({ label, actions: [{ name: 'close', label: '关闭' }] });

  it('is the bundle’s, with no definition read', () => {
    stubServer({});
    const getObjectSchema = served({});
    renderZh(<Chat messages={waitingCall()} />, { bundle: BUNDLE, getObjectSchema });
    expect(title()).toBe('重命名组织 · 组织');
    expect(getObjectSchema).not.toHaveBeenCalled();
  });

  it('is the global action’s alone for an action on no object', () => {
    stubServer({});
    renderZh(<Chat messages={waitingCall('action_rebuild_index')} />, { bundle: BUNDLE });
    expect(title()).toBe('重建索引');
  });

  it('is the served definition’s where the bundle has none', async () => {
    stubServer({});
    renderZh(<Chat messages={waitingCall('action_crm_lead__convert_lead')} />, {
      bundle: BUNDLE,
      getObjectSchema: served({ crm_lead: { label: '线索', actions: [{ name: 'convert_lead', label: '转为客户' }] } }),
    });
    await waitFor(() => expect(title()).toBe('转为客户 · 线索'));
  });

  it('tells two waiting cards of one label apart by their objects', async () => {
    stubServer({ row: { status: 'pending' } });
    renderZh(
      <Chat messages={turnOf(waitingPart('action_crm_case__close', '1'), waitingPart('action_crm_opportunity__close', '2'))} />,
      { getObjectSchema: served({ crm_case: closeOn({ en: 'Case', 'zh-CN': '工单' }), crm_opportunity: closeOn('商机') }) },
    );
    await waitFor(() => expect(titles()).toEqual(['关闭 · 工单', '关闭 · 商机']));
  });

  it('names the object by its machine name where neither the app nor the server labels it', async () => {
    stubServer({});
    // Served with no label.
    const { unmount } = renderZh(<Chat messages={waitingCall('action_crm_case__close')} />, {
      getObjectSchema: served({ crm_case: closeOn() }),
    });
    await waitFor(() => expect(title()).toBe('关闭 · crm_case'));
    unmount();

    // The definition is refused: the action's label is the bundle's.
    renderZh(<Chat messages={waitingCall('action_crm_quote__close')} />, { bundle: BUNDLE, getObjectSchema: served({}) });
    await act(async () => {});
    expect(title()).toBe('关闭 · crm_quote');
    // One long word: it has to break, or it pushes the badge out of a phone's card.
    expect(screen.getByText('关闭 · crm_quote')).toHaveClass('[overflow-wrap:anywhere]');
  });

  it('does not change when the decision lands', async () => {
    stubServer({ decision: () => reply(200, { status: 'executed', result: { ok: true } }) });
    const { unmount } = renderZh(<Chat messages={waitingCall()} />, { bundle: BUNDLE });
    const waiting = title();
    fireEvent.click(screen.getByText('APPROVE'));
    await waitFor(() => expect(badge()).toBe('已执行'));
    expect(title()).toBe(waiting);
    unmount();

    stubServer({ row: { status: 'failed' } });
    renderZh(<Chat messages={waitingCall()} />, { bundle: BUNDLE });
    await waitFor(() => expect(badge()).toBe('出错'));
    expect(title()).toBe(waiting);
  });

  describe('a label written per language', () => {
    /** What an action button on the object's page shows for this action. */
    function ButtonLabel({ action }: { action: { name: string; label: Label } }) {
      const localize = useActionTextLocalizer();
      return <output>{localize('crm_case', action).label as string}</output>;
    }

    it.each([
      ['zh-CN', { en: 'Close case', 'zh-CN': '关闭工单' }, '关闭工单'],
      // A regional reader of a map that names only the base language, and the other way round.
      ['pt-BR', { en: 'Close case', pt: 'Fechar caso' }, 'Fechar caso'],
      ['zh', { en: 'Close case', 'zh-CN': '关闭工单' }, '关闭工单'],
      // The reader's own script, whatever stands first.
      ['zh-TW', { 'zh-CN': '关闭工单', 'zh-TW': '關閉工單' }, '關閉工單'],
      // A language the map does not have.
      ['fr', { 'zh-CN': '关闭工单', en: 'Close case' }, 'Close case'],
    ] as Array<[string, Record<string, string>, string]>)('%s reads what an action button reads', async (language, label, expected) => {
      stubServer({});
      const action = { name: 'close', label };
      renderZh(
        <>
          <ButtonLabel action={action} />
          <Chat messages={waitingCall('action_crm_case__close')} />
        </>,
        { language, getObjectSchema: served({ crm_case: { label, actions: [action] } }) },
      );
      await waitFor(() => expect(title()).toBe(`${expected} · ${expected}`));
      expect(screen.getByRole('status')).toHaveTextContent(expected);
    });
  });

  it.each([
    // One separator: only its length says the name may be a shortened one.
    ['recalculate_line_discounts_for_the_contract', 1],
    // Cut right after an underscore: the hash's own makes a second separator.
    ['crm_opportunity_line_item_recalculate_discount', 2],
  ])('names a shortened tool by the action whose tool it is: %s', async (name, separators) => {
    stubServer({});
    const objectName = 'crm_opportunity_line_item';
    const toolName = actionToolName({ name, objectName });
    expect(toolName).toHaveLength(64);
    expect(toolName.split('__')).toHaveLength(separators + 1);
    renderZh(<Chat messages={waitingCall(toolName)} />, {
      getObjectSchema: served({
        [objectName]: { label: '商机明细', actions: [{ name: 'other', label: '别的' }, { name, label: '重新计算折扣' }] },
      }),
    });
    await waitFor(() => expect(title()).toBe('重新计算折扣 · 商机明细'));
  });

  it('splits a name with two separators only where one object declares the action', async () => {
    stubServer({});
    const toolName = 'action_crm__lead__convert';
    const today = 'Action CRM lead convert';
    const lead = { label: '线索', actions: [{ name: 'convert', label: '转化' }] };
    const { unmount } = renderZh(<Chat messages={waitingCall(toolName)} />, { getObjectSchema: served({ crm__lead: lead }) });
    await waitFor(() => expect(title()).toBe('转化 · 线索'));
    unmount();

    // Both readings are declared: the name does not say which one ran.
    const both = served({ crm__lead: lead, crm: { label: '客户', actions: [{ name: 'lead__convert', label: '另一个' }] } });
    renderZh(<Chat messages={waitingCall(toolName)} />, { getObjectSchema: both });
    await waitFor(() => expect(both).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(title()).toBe(today);
  });

  it('stays as it was where no label is known, and for a tool that is no action', async () => {
    stubServer({});
    // The object's label alone changes nothing: the title already names the object.
    const { unmount } = renderZh(<Chat messages={waitingCall()} />, {
      getObjectSchema: served({ sys_organization: { label: '组织', actions: [{ name: 'rename_organization' }] } }),
    });
    await act(async () => {});
    expect(title()).toBe('Action sys organization rename organization');
    unmount();

    renderZh(<Chat messages={waitingCall('describe_object')} />, { bundle: BUNDLE });
    expect(title()).toBe('查看对象的结构');
  });

  it('names a finished step the same way, with the object only where two steps have one label', async () => {
    stubServer({});
    const done = (toolName: string, id: string) => ({
      type: `tool-${toolName}`, toolCallId: `c${id}`, state: 'output-available', output: { ok: true },
    });
    renderZh(
      <Chat
        messages={turnOf(
          done(RENAME, '1'),
          done('action_crm_case__close', '2'),
          done('action_crm_opportunity__close', '3'),
          done('action_crm_opportunity__close', '4'),
        )}
      />,
      { bundle: BUNDLE, getObjectSchema: served({ crm_case: closeOn('工单'), crm_opportunity: closeOn('商机') }) },
    );
    const line = () => screen.getByTestId('tool-phase-steps').textContent;
    await waitFor(() => expect(line()).toBe('重命名组织 · 关闭 (工单) · 关闭 (商机) ×2'));
    // The rows behind the line carry the same names.
    fireEvent.click(screen.getByTestId('tool-phase-toggle'));
    const rows = screen.getByTestId('tool-phase-steps-expanded');
    for (const name of ['重命名组织', '关闭 (工单)', '关闭 (商机)']) expect(within(rows).getByText(name)).toBeInTheDocument();
  });

  it('is the name the AI Approvals inbox shows for the same action', async () => {
    const inboxRow = (id: string, object_name: string, action_name: string) => ({
      id, object_name, action_name, tool_name: actionToolName({ name: action_name, objectName: object_name }),
      tool_input: '{}', status: 'pending', proposed_at: new Date().toISOString(),
    });
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, {
      items: [
        inboxRow('p1', 'sys_organization', 'rename_organization'),
        inboxRow('p2', 'crm_lead', 'convert_lead'),
        inboxRow('p3', 'crm_lead', 'unnamed_action'),
        inboxRow('p4', 'crm_lead', 'close'),
      ],
      total: 4,
    })));
    renderZh(<AiPendingActionsInbox pollInterval={0} />, {
      bundle: BUNDLE,
      getObjectSchema: served({
        crm_lead: {
          actions: [
            { name: 'convert_lead', label: '转为客户' },
            { name: 'close', label: { en: 'Close lead', 'zh-CN': '关闭线索' } },
          ],
        },
      }),
    });
    const card = async (id: string) => screen.findByTestId(`ai-inbox-card-${id}`);
    expect(await card('p1')).toHaveTextContent('重命名组织');
    await waitFor(async () => expect(await card('p2')).toHaveTextContent('转为客户'));
    expect(await card('p3')).toHaveTextContent('unnamed_action');
    expect(await card('p4')).toHaveTextContent('关闭线索');
    // The drawer leads with it as well.
    fireEvent.click(screen.getByTestId('ai-inbox-card-view-p1'));
    expect(await screen.findByRole('heading', { name: '重命名组织' })).toBeInTheDocument();
  });
});

describe('what an approved action says it did', () => {
  const SENTENCE = '组织已改名为「华东分公司」。';
  /** The result's other text, written for the model: no place may say it. */
  const FOR_THE_MODEL = 'Organization renamed. Acknowledge it.';
  const answerOf = (extra: Record<string, unknown> = {}) => ({
    ok: true, action: 'rename_organization', message: FOR_THE_MODEL, result: { id: 'org_1' }, ...extra,
  });
  const WITH_SENTENCE = answerOf({ successMessage: SENTENCE });

  /** The line on the chat card, without the mark in front of it. */
  const cardLine = () => screen.getByTestId('tool-decision').lastElementChild?.textContent;
  const cardSettled = () => waitFor(() => expect(badge()).not.toMatch(/待确认|处理中/));

  /** The inbox with one row; a press gets `decision`. */
  function openInbox(row: Record<string, unknown>, decision?: Response) {
    const item = {
      id: 'pa_1', object_name: 'sys_organization', action_name: 'rename_organization', tool_name: RENAME,
      tool_input: '{}', proposed_at: new Date().toISOString(), ...row,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'POST' && decision ? decision : reply(200, { items: [item], total: 1 }),
      ),
    );
    renderZh(<AiPendingActionsInbox pollInterval={0} />);
  }

  interface Answer {
    status: string;
    result?: unknown;
    /** The HTTP answer to a press, where it is no 2xx. */
    refusal?: Response;
  }
  const pressAnswer = ({ status, result, refusal }: Answer) => refusal ?? reply(200, { status, result });
  const storedRow = ({ status, result }: Answer) => ({
    status, decided_by: 'u2', ...(result === undefined ? {} : { result: JSON.stringify(result) }),
  });

  /** The four places, each read through its own door: what it says for an answer. */
  const PLACES: Record<string, (answer: Answer) => Promise<string | null | undefined>> = {
    'the card after a press': async (answer) => {
      stubServer({ decision: () => pressAnswer(answer) });
      renderZh(<Chat messages={waitingCall()} />);
      fireEvent.click(screen.getByText('APPROVE'));
      await cardSettled();
      return cardLine();
    },
    'the card of a saved conversation': async (answer) => {
      stubServer({ row: storedRow(answer) });
      renderZh(<Chat messages={waitingCall()} />);
      await cardSettled();
      return cardLine();
    },
    'the inbox after a press': async (answer) => {
      openInbox({ status: 'pending' }, pressAnswer(answer));
      fireEvent.click(await screen.findByTestId('ai-inbox-card-approve-pa_1'));
      // The live region the outcome was always announced in.
      return (await screen.findByRole('alert')).textContent;
    },
    'the drawer of the inbox': async (answer) => {
      openInbox(storedRow(answer));
      fireEvent.click(await screen.findByTestId('ai-inbox-card-view-pa_1'));
      const drawer = await screen.findByRole('dialog');
      // The stored JSON stays under the sentence, for whoever checks the run.
      if (answer.result !== undefined) expect(drawer.querySelectorAll('pre')).toHaveLength(2);
      return screen.queryByTestId('ai-inbox-outcome')?.textContent ?? null;
    },
  };
  const places = Object.keys(PLACES);

  /** Every text on the page outside the drawer's raw JSON blocks. */
  const saidText = () => {
    const page = document.body.cloneNode(true) as HTMLElement;
    page.querySelectorAll('pre').forEach((node) => node.remove());
    return page.textContent;
  };

  it.each(places)('%s says the action’s own sentence', async (place) => {
    const said = await PLACES[place]({ status: 'executed', result: WITH_SENTENCE });
    expect(said).toBe(place === 'the inbox after a press' ? `对 pa_1… 的通过操作：${SENTENCE}` : SENTENCE);
    expect(saidText()).not.toContain(FOR_THE_MODEL);
  });

  /** What each place says without a sentence, by what became of the action. */
  const OWN_WORDS: Record<string, Record<string, string | null>> = {
    executed: {
      'the card after a press': '已通过，操作已执行。',
      'the card of a saved conversation': '已通过，操作已执行。',
      'the inbox after a press': '对 pa_1… 的通过操作：已执行',
      'the drawer of the inbox': null,
    },
    held: {
      'the card after a press': '审批中',
      'the card of a saved conversation': '审批中',
      'the inbox after a press': '对 pa_1… 的通过操作：审批中',
      'the drawer of the inbox': null,
    },
    failed: {
      'the card after a press': '名称已被占用。',
      'the card of a saved conversation': '操作已通过，但执行失败。',
      'the inbox after a press': '操作执行失败: 名称已被占用。',
      'the drawer of the inbox': null,
    },
  };

  const WITHOUT: Array<[string, Answer]> = [
    ['the key is absent', { status: 'executed', result: answerOf() }],
    ['the key is blank', { status: 'executed', result: answerOf({ successMessage: ' \n ' }) }],
    ['the key is no string', { status: 'executed', result: answerOf({ successMessage: { 'zh-CN': SENTENCE } }) }],
    ['the result is a plain string', { status: 'executed', result: SENTENCE }],
    ['there is no result', { status: 'executed' }],
    ['the result says it failed', { status: 'executed', result: answerOf({ ok: false, successMessage: SENTENCE }) }],
    ['the action is held', { status: 'held', result: WITH_SENTENCE }],
    ['the run failed', { status: 'failed', result: WITH_SENTENCE, refusal: reply(422, { ...SPENT, result: WITH_SENTENCE }) }],
  ];

  it.each(WITHOUT.flatMap(([name, answer]) => places.map((place) => [place, name, answer] as const)))(
    '%s keeps its own words where %s',
    async (place, _name, answer) => {
      expect(await PLACES[place](answer)).toBe(OWN_WORDS[answer.status][place]);
      expect(saidText()).not.toContain(FOR_THE_MODEL);
    },
  );

  it('an older row whose result is no JSON keeps the card’s words', async () => {
    stubServer({ row: { status: 'executed', result: SENTENCE } });
    renderZh(<Chat messages={waitingCall()} />);
    await cardSettled();
    expect(cardLine()).toBe('已通过，操作已执行。');
  });

  it.each(places)('%s draws it as plain text, holes and all', async (place) => {
    const odd = '**A** <b>B</b> $t(common.ok) {{id}} $&';
    expect(await PLACES[place]({ status: 'executed', result: answerOf({ successMessage: odd }) })).toContain(odd);
    expect(document.body.querySelector('b')).toBeNull();
  });

  it('breaks one long word in every place', async () => {
    const long = `订单${'SO20260001'.repeat(12)}已关闭`;
    const answer = { status: 'executed', result: answerOf({ successMessage: long }) };
    for (const place of places) {
      await PLACES[place](answer);
      const node = screen.getByText((_text, element) => element?.children.length === 0 && Boolean(element.textContent?.includes(long)) && element.tagName !== 'PRE');
      expect(node).toHaveClass('[overflow-wrap:anywhere]');
      cleanup();
    }
  });

  describe('a decision made in the details panel of the inbox', () => {
    /** An inbox whose list follows its one row, as the server's does; opened on that row's panel. */
    async function openPanel(
      tab: '待审批' | '全部',
      { status = 'executed', result = WITH_SENTENCE as unknown, pollInterval = 0 } = {},
    ) {
      const row: Record<string, unknown> = {
        id: 'pa_1', object_name: 'sys_organization', action_name: 'rename_organization', tool_name: RENAME,
        tool_input: '{}', proposed_at: new Date().toISOString(), status: 'pending',
      };
      const list = (url: string) => {
        const asked = new URL(url, 'http://localhost').searchParams.get('status');
        const items = !asked || asked === row.status ? [{ ...row }] : [];
        return reply(200, { items, total: items.length });
      };
      const server = { row, list: async (url: string): Promise<Response> => list(url) };
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method !== 'POST') return server.list(url);
        if (url.endsWith('/reject')) {
          Object.assign(row, { status: 'rejected', decided_by: 'u2' });
          return reply(200, { status: 'rejected', id: 'pa_1' });
        }
        Object.assign(row, { status, decided_by: 'u2', result: JSON.stringify(result) });
        return reply(200, { status, result });
      }));
      renderZh(<AiPendingActionsInbox pollInterval={pollInterval} />);
      await screen.findByTestId('ai-inbox-card-view-pa_1');
      if (tab === '全部') fireEvent.mouseDown(screen.getByRole('tab', { name: tab }), { button: 0 });
      await waitFor(() => expect(screen.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true'));
      fireEvent.click(await screen.findByTestId('ai-inbox-card-view-pa_1'));
      const panel = await screen.findByRole('dialog');
      return { server, list, press: (name: string) => fireEvent.click(within(panel).getByRole('button', { name })) };
    }
    /** No panel over the page, and the line in reach: `findByRole` skips what a dialog hides. */
    async function saysOnThePage(line: string) {
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('alert')).toHaveTextContent(line);
    }

    it('on the Pending tab: the panel closes with its row, and the line is in reach', async () => {
      const { press } = await openPanel('待审批');
      press('通过并执行');
      await saysOnThePage(`对 pa_1… 的通过操作：${SENTENCE}`);
      // It is closed, not only hidden: the row on another tab does not open it again.
      fireEvent.mouseDown(screen.getByRole('tab', { name: '全部' }), { button: 0 });
      await screen.findByTestId('ai-inbox-card-view-pa_1');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('on the All tab: the row stays, and the panel says the sentence itself', async () => {
      const { press } = await openPanel('全部');
      press('通过并执行');
      const panel = screen.getByRole('dialog');
      await waitFor(() => expect(within(panel).getByTestId('ai-inbox-outcome')).toHaveTextContent(SENTENCE));
      expect(within(panel).getByText('已执行')).toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: '通过并执行' })).not.toBeInTheDocument();
      await act(async () => {});
      expect(screen.getByRole('dialog')).toBe(panel);
    });

    it('an action that is held leaves the Pending tab the same way', async () => {
      const { press } = await openPanel('待审批', { status: 'held' });
      press('通过并执行');
      await saysOnThePage('对 pa_1… 的通过操作：审批中');
    });

    it('a rejection closes the reason dialog and the panel', async () => {
      const { press } = await openPanel('待审批');
      press('拒绝');
      fireEvent.click(await screen.findByTestId('ai-inbox-reject-confirm'));
      await saysOnThePage('对 pa_1… 的拒绝操作：已拒绝');
    });

    it('a row that somebody else decided takes its panel with it', async () => {
      const { server } = await openPanel('待审批', { pollInterval: 20 });
      server.row.status = 'rejected';
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByText('暂无待处理操作')).toBeInTheDocument();
    });

    it('stays open while the list is read again, and when that read fails', async () => {
      const { server, list } = await openPanel('待审批', { pollInterval: 20 });
      const open = () => expect(within(screen.getByRole('dialog')).getByRole('button', { name: '通过并执行' })).toBeEnabled();
      let answer: (response: Response) => void = () => {};
      const next = () => new Promise<Response>((resolve) => { answer = resolve; });
      const reads = vi.fn(next);
      server.list = reads;
      await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
      open();
      await act(async () => answer(reply(502, {})));
      await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
      open();
      await act(async () => answer(list('/api/v1/ai/pending-actions?status=pending')));
      await waitFor(() => expect(reads).toHaveBeenCalledTimes(3));
      open();
    });
  });

  it('tells the assistant what it was told before, with the key in the raw result', async () => {
    stubServer({ decision: () => reply(200, { status: 'executed', result: WITH_SENTENCE }) });
    const told = vi.fn();
    function Continuing() {
      const messages = React.useMemo(() => waitingCall(), []);
      const hitl = useHitlInChat({ messages, continueConversation: told });
      return <button onClick={() => void hitl.decide('c1', true)}>PRESS</button>;
    }
    renderZh(<Continuing />);
    fireEvent.click(screen.getByText('PRESS'));
    await waitFor(() => expect(told).toHaveBeenCalledTimes(1));
    expect(told.mock.calls[0][0]).toContain(`It executed successfully with result: ${JSON.stringify(WITH_SENTENCE)}.`);
  });

  // The two tools that are no action answer in shapes of their own, with no such key.
  it.each([
    ['the sample-data cleanup', { status: 'cleared', removed: 3 }],
    ['the package removal', { status: 'removed', packageId: 'com.acme.crm' }],
  ])('%s keeps the card’s words', async (name, result) => {
    stubServer({ row: { status: 'executed', result: JSON.stringify(result) } });
    renderZh(<Chat messages={CARDS.find(([card]) => card === name)![1]()} />);
    await cardSettled();
    expect(cardLine()).toBe('已通过，操作已执行。');
  });

  it('a record write keeps its own card', async () => {
    const card = () =>
      waitingCall('update_record', {
        recordWrite: { operation: 'update', objectName: 'crm_lead', objectLabel: '线索', recordId: 'r1', fields: [{ name: 'phone', value: '1' }], dropped: [] },
      });
    // Even with the key it says "written" and links the record; it has no line of the shared strip.
    const result = { status: 'written', objectName: 'crm_lead', recordId: 'r1', successMessage: SENTENCE };
    stubServer({ row: { status: 'executed', result: JSON.stringify(result) } });
    renderZh(<Chat messages={card()} />);
    await cardSettled();
    expect(screen.getByTestId('record-write-decision')).toHaveTextContent(/^Written$/);
    expect(screen.queryByTestId('tool-decision')).not.toBeInTheDocument();
  });
});
