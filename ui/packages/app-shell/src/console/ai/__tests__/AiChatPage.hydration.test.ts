// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { toRuntimeMessages, useObjectChat } from '@object-ui/plugin-chatbot';
import { hydratedMessagesToChatMessages } from '../AiChatPage';
import {
  aiMessageRowsToServerMessages,
  sanitizeChatMessagesForCache,
  toUIMessages,
  type HydratedUIMessage,
} from '../../../hooks/useChatConversation';

// Stands in for the AI SDK store: what the hook puts in is what it maps back.
vi.mock('@ai-sdk/react', () => ({
  useChat: (opts: { messages?: unknown[] }) => ({
    messages: opts.messages ?? [],
    status: 'ready',
    error: undefined,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    stop: vi.fn(),
    setMessages: vi.fn(),
  }),
}));

function assistantWith(parts: HydratedUIMessage['parts']): HydratedUIMessage[] {
  return [{ id: 'm1', role: 'assistant', parts }];
}

describe('AiChatPage hydration — tool invocation states', () => {
  it('promotes STATELESS tool parts to output-available (server ModelMessage tool-call entries)', () => {
    // Server conversations persist ModelMessage content: `tool-call` entries
    // carry toolName/toolCallId but NO UI state. Hydrated history has ended,
    // so stateless must render Completed — not an eternal "Running" chip.
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        { type: 'tool-call', toolCallId: 't1', toolName: 'propose_blueprint' },
      ]),
    );
    expect(msg.toolInvocations).toEqual([
      { toolCallId: 't1', toolName: 'propose_blueprint', state: 'output-available' },
    ]);
  });

  it('promotes dangling mid-stream states to output-available', () => {
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        { type: 'tool-add_field', toolCallId: 't1', toolName: 'add_field', state: 'input-available' },
        { type: 'tool-create_metadata', toolCallId: 't2', toolName: 'create_metadata', state: 'input-streaming' },
      ]),
    );
    expect(msg.toolInvocations?.map((t) => t.state)).toEqual(['output-available', 'output-available']);
  });

  it('preserves genuine terminal states', () => {
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        { type: 'tool-add_field', toolCallId: 't1', toolName: 'add_field', state: 'output-error', errorText: 'boom' },
        { type: 'tool-verify_build', toolCallId: 't2', toolName: 'verify_build', state: 'output-denied' },
      ]),
    );
    expect(msg.toolInvocations).toEqual([
      { toolCallId: 't1', toolName: 'add_field', state: 'output-error', errorText: 'boom' },
      { toolCallId: 't2', toolName: 'verify_build', state: 'output-denied' },
    ]);
  });

});

describe('shared-conversation render — flat ai_messages rows → one assistant turn', () => {
  // Reproduces the public `/s/:token` share bug: the endpoint returns FLAT
  // `ai_messages` rows, which the read-only page must put through the SAME
  // hydrate pipeline as the live chat. Before the fix it dumped the raw
  // `{"type":"tool-result",…}` envelope as text; this pins that the full
  // raw-rows → ServerMessage → toUIMessages → map chain yields the tool call
  // on its assistant turn.
  it('recovers the tool call from the raw shared rows', () => {
    const envelope = JSON.stringify({
      status: 'blueprint_proposed',
      blueprint: {
        summary: 'A simple MES',
        assumptions: ['Single production line'],
        objects: [{ name: 'work_order', label: '工单', fields: [{ name: 'no' }, { name: 'qty' }] }],
      },
      counts: { objects: 1, views: 0, dashboards: 0, seedData: 0 },
      questions: [],
    });
    const chat = hydratedMessagesToChatMessages(
      toUIMessages(
        aiMessageRowsToServerMessages([
          { id: 'u1', role: 'user', content: '帮我开发一个mes' },
          {
            id: 'a1',
            role: 'assistant',
            content: '我来帮您开发一个MES。',
            tool_calls: JSON.stringify([
              { type: 'tool-call', toolCallId: 'c1', toolName: 'propose_blueprint', input: {} },
            ]),
          },
          {
            id: 't1',
            role: 'tool',
            tool_call_id: 'c1',
            content: JSON.stringify([
              { type: 'tool-result', toolCallId: 'c1', toolName: 'propose_blueprint', output: { type: 'text', value: envelope } },
            ]),
          },
        ]),
      ),
    );
    // No standalone tool message leaks into the transcript.
    expect(chat.map((m) => m.role)).toEqual(['user', 'assistant']);
    const assistant = chat[1];
    expect(assistant.content).toBe('我来帮您开发一个MES。');
    expect(assistant.toolInvocations?.[0]).toMatchObject({
      toolCallId: 'c1',
      toolName: 'propose_blueprint',
      state: 'output-available',
    });
  });
});

describe('AiChatPage hydration — the approval envelope and the pending-action id (objectui#8442)', () => {
  // The mapper used to build an invocation from six things and neither of these
  // was one of them, so a rehydrated pending approval arrived carrying a state
  // that says "a human must decide" and nothing a decision could be made WITH.
  //
  // The two halves arrive from different places, which is why they are pinned
  // separately: the AI SDK's `approval` envelope is persisted ON THE PART, and
  // the ObjectStack `pendingActionId` lives only inside the tool RESULT — it is
  // never a part key — so it is derived by the same detector the live mapper
  // (`mapMessages.extractToolInvocations`) uses.

  it('carries the AI SDK approval envelope persisted on the part', () => {
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        {
          type: 'tool-action_delete_task',
          toolCallId: 't1',
          toolName: 'action_delete_task',
          state: 'approval-requested',
          approval: { id: 'apr_1', isAutomatic: false },
        },
      ]),
    );
    expect(msg.toolInvocations?.[0]).toMatchObject({
      state: 'approval-requested',
      approval: { id: 'apr_1', isAutomatic: false },
    });
  });

  it('keeps every declared member of a full envelope and drops nothing declared', () => {
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        {
          type: 'tool-action_delete_task',
          toolCallId: 't1',
          toolName: 'action_delete_task',
          state: 'approval-responded',
          approval: {
            id: 'apr_2',
            approved: true,
            reason: 'operator confirmed',
            isAutomatic: false,
            signature: 'sig_abc',
          },
        },
      ]),
    );
    expect(msg.toolInvocations?.[0]?.approval).toEqual({
      id: 'apr_2',
      approved: true,
      reason: 'operator confirmed',
      isAutomatic: false,
      signature: 'sig_abc',
    });
  });

  it('REFUSES an envelope with no usable id rather than passing the shape through', () => {
    // `HydratedUIMessagePart` is an open record: whatever the server wrote is
    // reachable and UNVERIFIED. An `approval` without an `id` cannot be replied
    // on, so carrying it would hand the UI a half-envelope to guess at.
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        { type: 'tool-x', toolCallId: 't1', toolName: 'x', approval: { approved: true } },
        { type: 'tool-y', toolCallId: 't2', toolName: 'y', approval: 'apr_3' },
        { type: 'tool-z', toolCallId: 't3', toolName: 'z', approval: { id: '' } },
      ]),
    );
    expect(msg.toolInvocations?.map((t) => t.approval)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('lifts pendingActionId out of the persisted HITL result envelope', () => {
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        {
          type: 'tool-call',
          toolCallId: 't1',
          toolName: 'action_delete_task',
          output: { status: 'pending_approval', pendingActionId: 'pa_42' },
        },
      ]),
    );
    // Without this the invocation reaches `useHitlInChat` un-indexed — the hook
    // keys its map on `pendingActionId` and skips any invocation without one,
    // so Approve / Reject has no id to POST.
    expect(msg.toolInvocations?.[0]?.pendingActionId).toBe('pa_42');
  });

  it('lifts it through the persisted {type:text,value} wrapper too', () => {
    // The shape the server really persists for a tool result on this path.
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        {
          type: 'tool-call',
          toolCallId: 't1',
          toolName: 'action_delete_task',
          output: {
            type: 'text',
            value: JSON.stringify({ status: 'pending_approval', pendingActionId: 'pa_43' }),
          },
        },
      ]),
    );
    expect(msg.toolInvocations?.[0]?.pendingActionId).toBe('pa_43');
  });

  it('leaves pendingActionId absent when the result is not a HITL proposal', () => {
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        {
          type: 'tool-call',
          toolCallId: 't1',
          toolName: 'verify_build',
          output: { status: 'ok' },
        },
      ]),
    );
    expect(msg.toolInvocations?.[0]?.pendingActionId).toBeUndefined();
    expect('pendingActionId' in (msg.toolInvocations?.[0] ?? {})).toBe(false);
  });

  it('lifts it through the full ModelMessage round trip (call row + separate tool-result row)', () => {
    // The server-backed shape: the CALL and its RESULT are different rows, and
    // `toUIMessages` merges the result onto the call part.
    const chat = hydratedMessagesToChatMessages(
      toUIMessages(
        aiMessageRowsToServerMessages([
          { id: 'u1', role: 'user', content: 'delete the task' },
          {
            id: 'a1',
            role: 'assistant',
            content: 'This needs your approval.',
            tool_calls: JSON.stringify([
              {
                type: 'tool-call',
                toolCallId: 'c1',
                toolName: 'action_delete_task',
                input: {},
              },
            ]),
          },
          {
            id: 't1',
            role: 'tool',
            tool_call_id: 'c1',
            content: JSON.stringify([
              {
                type: 'tool-result',
                toolCallId: 'c1',
                toolName: 'action_delete_task',
                output: {
                  type: 'text',
                  value: JSON.stringify({
                    status: 'pending_approval',
                    pendingActionId: 'pa_44',
                  }),
                },
              },
            ]),
          },
        ]),
      ),
    );
    const tool = chat[1]?.toolInvocations?.[0];
    expect(tool?.pendingActionId).toBe('pa_44');
    // TURNED OVER by objectui#9233, in place and deliberately: this line used
    // to assert `output-available` — not because that was right, but because it
    // was what the pipeline DID. objectui#8442 pinned the defective reading
    // rather than describing it, precisely so the card that fixed it would meet
    // a red line here instead of a stale sentence. This is that red line, paid.
    //
    // What changed: `mergeToolResultsInto` (useChatConversation.ts) no longer
    // overwrites the state when the merged result carries the HITL pending
    // envelope — it promotes to `approval-requested`, exactly as the live mapper
    // (`mapMessages.extractToolInvocations`) already did. So both halves of an
    // actionable approval now survive the ModelMessage sub-path: the id the hook
    // indexes on, and the state `ChatbotEnhanced`'s `isAwaitingApproval` gate
    // reads. The operator gets a real Approve / Reject card after a reload.
    expect(tool?.state).toBe('approval-requested');
  });
});

describe('AiChatPage hydration — the data tools\' source block (objectstack#31868)', () => {
  it('lifts answerSource from a persisted tool result, so "How this was computed" survives a reload', () => {
    const source = {
      object: 'crm_opportunity',
      label: 'Opportunities',
      filter: { stage: 'open' },
      scope: 'visible_to_you',
      groupBy: ['owner'],
      aggregations: [{ function: 'sum', field: 'amount' }],
      orderBy: [{ field: 'amount', order: 'desc' }],
      records: 7,
      line: 'Summed the amount of 7 open opportunities',
    };
    const [msg] = hydratedMessagesToChatMessages(
      assistantWith([
        {
          type: 'tool-aggregate_data',
          toolCallId: 't1',
          toolName: 'aggregate_data',
          state: 'output-available',
          output: { type: 'text', value: JSON.stringify({ rows: [{ owner: 'u1', amount: 1 }], source }) },
        },
      ]),
    );
    // The same lifted copy the live mapper gives: the block as the contract
    // (ObjectQuerySourceSchema) parses it.
    expect(msg.toolInvocations?.[0].answerSource).toEqual(source);
  });
});

describe('AiChatPage hydration — the turn a reloaded message was stored under (objectstack#31865)', () => {
  it('hands the chat each message\'s turnId, which the answer\'s rating addresses', () => {
    const chat = hydratedMessagesToChatMessages([
      { id: 'row-1', role: 'user', parts: [{ type: 'text', text: 'How many open deals?' }], turnId: 'turn-9' },
      { id: 'row-2', role: 'assistant', parts: [{ type: 'text', text: 'There are 12 open deals.' }], turnId: 'turn-9' },
      { id: 'row-3', role: 'assistant', parts: [{ type: 'text', text: 'Stored with no turn.' }], turnId: null },
      { id: 'row-4', role: 'assistant', parts: [{ type: 'text', text: 'From the cache.' }] },
    ]);
    expect(chat.map((m) => m.turnId)).toEqual(['turn-9', 'turn-9', null, undefined]);
    expect('turnId' in chat[3]).toBe(false);
  });
});

describe('AiChatPage hydration — a turn\'s citations land on its answer (objectstack#39507)', () => {
  const CITATION = { object: 'policy', id: 'pol_7', quote: 'Applies to every contractor on site.' };
  const citeRow = (id: string, output: unknown): HydratedUIMessage => ({
    id,
    role: 'assistant',
    parts: [{ type: 'tool-cite_records', toolCallId: `c-${id}`, toolName: 'cite_records', state: 'output-available', output }],
  });

  it('the stored cite_records step\'s list moves to the turn\'s last assistant message, and the next turn carries none', () => {
    const chat = hydratedMessagesToChatMessages([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Who does the policy cover?' }] },
      citeRow('a1', { type: 'text', value: JSON.stringify({ citations: [CITATION] }) }),
      { id: 'a2', role: 'assistant', parts: [{ type: 'text', text: 'Every contractor on site.' }] },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Thanks' }] },
      { id: 'a3', role: 'assistant', parts: [{ type: 'text', text: 'You are welcome.' }] },
    ]);
    const byId = Object.fromEntries(chat.map((m) => [m.id, m]));
    expect('recordCitations' in byId.a1).toBe(false);
    expect(byId.a2.recordCitations).toEqual([CITATION]);
    expect('recordCitations' in byId.a3).toBe(false);
  });

  it('a turn\'s last message that carries its own list keeps it; CONTROL: a single cited answer is unchanged', () => {
    const own = { ...CITATION, quote: 'Revision 3 published 2026-10-01' };
    const chat = hydratedMessagesToChatMessages([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'q' }] },
      citeRow('a1', { citations: [CITATION] }),
      citeRow('a2', { citations: [own] }),
    ]);
    expect('recordCitations' in chat[1]).toBe(false);
    expect(chat[2].recordCitations).toEqual([own]);
    const [single] = hydratedMessagesToChatMessages([citeRow('a9', { citations: [CITATION] })]);
    expect(single.recordCitations).toEqual([CITATION]);
  });
});

describe('AiChatPage hydration — a reloaded answer keeps its live tables (objectstack#43425)', () => {
  type Rows = NonNullable<Parameters<typeof toUIMessages>[0]>;
  type Chat = ReturnType<typeof hydratedMessagesToChatMessages>;
  const CONDITIONS = [
    { field: 'billable', operator: 'equals', value: true },
    { field: 'hours', operator: 'greater_than', value: 1 },
  ];
  const ENTRIES = {
    object: 'fr_time_entry',
    filter: { logic: 'and', conditions: CONDITIONS },
    sort: [{ field: 'work_date', order: 'desc' }],
    columns: ['project', 'hours'],
    total: 4538,
    askedAt: '2026-12-22T18:16:29.221Z',
  };
  /** The same records read again, sorted another way and with the conditions the other way round. */
  const ENTRIES_AGAIN = {
    ...ENTRIES,
    filter: { logic: 'and', conditions: [...CONDITIONS].reverse() },
    sort: [{ field: 'hours', order: 'asc' }],
  };
  const PROJECTS = { object: 'fr_project', columns: ['name'], total: 41, askedAt: ENTRIES.askedAt };
  const TEXT = 'There are 4,538 billable entries; the full list is in the table below.';

  /** One turn as the server returns it: per read a call row and its `tool` row, then the answer. */
  const turn = (n: number, tables: unknown[], turnId?: string): Rows => {
    const stamp = turnId ? { turnId } : {};
    return [
      { id: `u${n}`, role: 'user', content: 'List all billable time entries', ...stamp },
      ...tables.flatMap((table, i): Rows => {
        const call = { toolCallId: `tc-${n}-${i}`, toolName: 'query_records' };
        const value = JSON.stringify({ count: 20, total: 4538, table, columns: ['preview_only'], rows: [['Preview row']] });
        return [
          { id: `a${n}-${i}`, role: 'assistant', content: [{ type: 'tool-call', ...call, input: {} }], ...stamp },
          {
            id: `t${n}-${i}`,
            role: 'tool',
            content: [{ type: 'tool-result', ...call, output: { type: 'text', value } }],
            ...stamp,
          },
        ];
      }),
      { id: `a${n}`, role: 'assistant', content: TEXT, ...stamp },
    ];
  };
  const reload = (rows: Rows) => hydratedMessagesToChatMessages(toUIMessages(rows));
  /** Each assistant message's text and tables, in order. */
  const answers = (chat: ReadonlyArray<Pick<Chat[number], 'role' | 'content' | 'tables'>>) =>
    chat.filter((m) => m.role === 'assistant').map((m) => ({ text: m.content, tables: m.tables }));
  /** The restored thread as the chat draws it: through `useObjectChat`'s store and its live mapper. */
  const drawn = (chat: Chat) => {
    let shown: ReturnType<typeof useObjectChat>['messages'] = [];
    const Probe = () => {
      shown = useObjectChat({
        api: 'https://example.test/api/v1/ai/agents/ask/chat',
        conversationId: 'c1',
        initialMessages: chat,
      }).messages;
      return null;
    };
    renderToString(createElement(Probe));
    return toRuntimeMessages(shown);
  };

  const CASES: Array<[string, unknown[], unknown[]]> = [
    ['one read', [ENTRIES], [ENTRIES]],
    ['the same records read twice: one table, the last', [ENTRIES, ENTRIES_AGAIN], [ENTRIES_AGAIN]],
    ['two different reads: two tables, in order', [ENTRIES, PROJECTS], [ENTRIES, PROJECTS]],
    ['a repeat after another read keeps its place', [ENTRIES, PROJECTS, ENTRIES_AGAIN], [ENTRIES_AGAIN, PROJECTS]],
  ];

  it.each(CASES)('rows of one turn (folded into one message): %s', (_name, reads, expected) => {
    const chat = reload(turn(1, reads, 'turn-1'));
    expect(answers(chat)).toEqual([{ text: TEXT, tables: expected }]);
    expect(answers(drawn(chat))).toEqual([{ text: TEXT, tables: expected }]);
  });

  it.each(CASES)('rows with no turn (separate messages), on the answer and on no round: %s', (_name, reads, expected) => {
    const chat = reload(turn(1, reads));
    const rounds = reads.map(() => ({ text: '', tables: undefined }));
    expect(answers(chat)).toEqual([...rounds, { text: TEXT, tables: expected }]);
    // …and drawn once: the chat's own mapper finds no second copy on a round.
    expect(answers(drawn(chat))).toEqual([...rounds, { text: TEXT, tables: expected }]);
  });

  it('a round keeps the rest of its result, in the form it was stored in', () => {
    const rows = turn(1, [ENTRIES]);
    const round = reload(rows).find((m) => m.toolInvocations?.length)!;
    const result = round.toolInvocations![0].result as { type: string; value: string };
    expect(result.type).toBe('text');
    expect(JSON.parse(result.value)).toEqual({ count: 20, total: 4538, columns: ['preview_only'], rows: [['Preview row']] });
  });

  it('a table stays in its own turn', () => {
    const chat = reload([...turn(1, [ENTRIES]), ...turn(2, []), ...turn(3, [ENTRIES])]);
    expect(answers(chat).filter((a) => a.text)).toEqual([
      { text: TEXT, tables: [ENTRIES] },
      { text: TEXT, tables: undefined },
      { text: TEXT, tables: [ENTRIES] },
    ]);
  });

  it('an answer that carries its own live tables gains no second copy of one, and keeps a round\'s other read', () => {
    const live = (data: unknown) => ({ type: 'data-table', id: 't', data });
    const withLive = (...tables: unknown[]) => {
      const ui = toUIMessages(turn(1, tables));
      ui[ui.length - 1].parts.push(live(ENTRIES));
      return answers(hydratedMessagesToChatMessages(ui)).map((a) => a.tables);
    };
    expect(withLive(ENTRIES)).toEqual([undefined, [ENTRIES]]);
    expect(withLive(PROJECTS)).toEqual([undefined, [PROJECTS, ENTRIES]]);
  });

  it('a stored table the contract refuses is not drawn, and the answer stands', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const chat = reload(turn(1, [{ ...ENTRIES, rows: [['Secret']] }]));
      expect(answers(chat).at(-1)).toEqual({ text: TEXT, tables: undefined });
    } finally {
      warn.mockRestore();
    }
  });

  it('the browser cache of a reloaded thread restores the same tables', () => {
    const chat = reload(turn(1, [ENTRIES, PROJECTS]));
    const cached = JSON.parse(JSON.stringify(sanitizeChatMessagesForCache(chat)));
    expect(answers(hydratedMessagesToChatMessages(cached)).at(-1)).toEqual({ text: TEXT, tables: [ENTRIES, PROJECTS] });
  });
});
