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
 *   the AI Approvals inbox shows; with no label known it stays as it was.
 *
 * The hook, the card and the inbox run through their real doors in Chinese.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { actionToolName } from '@objectstack/spec/ai';
import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';
import { AdapterCtx, type ContextAdapter } from '@object-ui/react';
import { AiPendingActionsInbox } from '../AiPendingActionsInbox';
import { ChatbotEnhanced, type ChatbotEnhancedMessage, type ToolDecisionState } from '../ChatbotEnhanced';
import { uiMessagesToChatMessages } from '../mapMessages';
import { useHitlInChat } from '../useHitlInChat';

const RENAME = 'action_sys_organization__rename_organization';
/** What the badge reads while nobody has decided. */
const WAITING = '待确认';

/** One assistant turn whose tool call waits for a person's confirmation. */
const waitingCall = (toolName = RENAME, extra: Record<string, unknown> = {}) =>
  uiMessagesToChatMessages([
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: `tool-${toolName}`,
          toolCallId: 'c1',
          state: 'output-available',
          input: { name: 'ACME' },
          output: { type: 'text', value: JSON.stringify({ status: 'pending_confirmation', pendingId: 'pa_1', ...extra }) },
        },
      ],
    },
  ]);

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
  { bundle, getObjectSchema }: { bundle?: object; getObjectSchema?: (name: string) => Promise<unknown> } = {},
) {
  return render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }}>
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
    objects: { sys_organization: { _actions: { rename_organization: { label: '重命名组织' } } } },
    globalActions: { rebuild_index: { label: '重建索引' } },
  };
  /** The object definitions the server serves; asking for any other fails. */
  const served = (defs: Record<string, Array<{ name: string; label: string }>>) =>
    vi.fn(async (name: string) => {
      if (!defs[name]) throw new Error(`no object ${name}`);
      return { name, actions: defs[name] };
    });

  it('is the bundle’s, with no definition read', () => {
    stubServer({});
    const getObjectSchema = served({});
    renderZh(<Chat messages={waitingCall()} />, { bundle: BUNDLE, getObjectSchema });
    expect(title()).toBe('重命名组织');
    expect(getObjectSchema).not.toHaveBeenCalled();
  });

  it('is the global action’s for an action on no object', () => {
    stubServer({});
    renderZh(<Chat messages={waitingCall('action_rebuild_index')} />, { bundle: BUNDLE });
    expect(title()).toBe('重建索引');
  });

  it('is the served definition’s where the bundle has none', async () => {
    stubServer({});
    renderZh(<Chat messages={waitingCall('action_crm_lead__convert_lead')} />, {
      bundle: BUNDLE,
      getObjectSchema: served({ crm_lead: [{ name: 'convert_lead', label: '转为客户' }] }),
    });
    await waitFor(() => expect(title()).toBe('转为客户'));
  });

  it('names a shortened tool by the action whose tool it is', async () => {
    stubServer({});
    const objectName = 'crm_opportunity_line_item';
    const name = 'crm_opportunity_line_item_recalculate_discount';
    const toolName = actionToolName({ name, objectName });
    expect(toolName).toHaveLength(64);
    renderZh(<Chat messages={waitingCall(toolName)} />, {
      getObjectSchema: served({ [objectName]: [{ name: 'other', label: '别的' }, { name, label: '重新计算折扣' }] }),
    });
    await waitFor(() => expect(title()).toBe('重新计算折扣'));
  });

  it('splits a name with two separators only where one object declares the action', async () => {
    stubServer({});
    const toolName = 'action_crm__lead__convert';
    const today = 'Action CRM lead convert';
    const { unmount } = renderZh(<Chat messages={waitingCall(toolName)} />, {
      getObjectSchema: served({ crm__lead: [{ name: 'convert', label: '转化' }] }),
    });
    await waitFor(() => expect(title()).toBe('转化'));
    unmount();

    // Both readings are declared: the name does not say which one ran.
    const both = served({ crm__lead: [{ name: 'convert', label: '转化' }], crm: [{ name: 'lead__convert', label: '另一个' }] });
    renderZh(<Chat messages={waitingCall(toolName)} />, { getObjectSchema: both });
    await waitFor(() => expect(both).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(title()).toBe(today);
  });

  it('stays as it was where no label is known, and for a tool that is no action', async () => {
    stubServer({});
    const { unmount } = renderZh(<Chat messages={waitingCall()} />, { getObjectSchema: served({}) });
    await act(async () => {});
    expect(title()).toBe('Action sys organization rename organization');
    unmount();

    renderZh(<Chat messages={waitingCall('describe_object')} />, { bundle: BUNDLE });
    expect(title()).toBe('查看对象的结构');
  });

  it('names a finished step the same way', () => {
    stubServer({});
    const messages = uiMessagesToChatMessages([
      { id: 'a1', role: 'assistant', parts: [{ type: `tool-${RENAME}`, toolCallId: 'c1', state: 'output-available', output: { ok: true } }] },
    ]);
    renderZh(<Chat messages={messages} />, { bundle: BUNDLE });
    expect(screen.getByTestId('tool-phase-steps')).toHaveTextContent('重命名组织');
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
      ],
      total: 3,
    })));
    renderZh(<AiPendingActionsInbox pollInterval={0} />, {
      bundle: BUNDLE,
      getObjectSchema: served({ crm_lead: [{ name: 'convert_lead', label: '转为客户' }] }),
    });
    const card = async (id: string) => screen.findByTestId(`ai-inbox-card-${id}`);
    expect(await card('p1')).toHaveTextContent('重命名组织');
    await waitFor(async () => expect(await card('p2')).toHaveTextContent('转为客户'));
    expect(await card('p3')).toHaveTextContent('unnamed_action');
    // The drawer leads with it as well.
    fireEvent.click(screen.getByTestId('ai-inbox-card-view-p1'));
    expect(await screen.findByRole('heading', { name: '重命名组织' })).toBeInTheDocument();
  });
});
