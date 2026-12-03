// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Hydration regression tests for the AI chat conversation loader.
 *
 * The server persists conversations in ModelMessage format: a tool CALL lives on
 * the assistant message, while its RESULT lives in a SEPARATE `tool`-role row.
 * Earlier `toUIMessages` dropped the `tool` row entirely, so the result (and the
 * ADR-0033 draft envelope it carries) was lost on reload — the build card +
 * Publish button vanished on refresh. These tests pin the fix: the result is
 * merged back onto the assistant tool-call part so the chat can rebuild the
 * draft affordances after a refresh.
 */
import { describe, it, expect } from 'vitest';
import { aiMessageRowsToServerMessages, toUIMessages } from './useChatConversation';
import type { HydratedUIMessage } from './useChatConversation';

describe('toUIMessages — merging tool-results onto the call (refresh survival)', () => {
  const draftEnvelope = {
    status: 'drafted',
    drafted: [
      { type: 'object', name: 'expense' },
      { type: 'app', name: 'expense_tracker' },
    ],
    packageId: 'com.workspace',
    materialized: true,
  };

  const rows = [
    { id: 'u1', role: 'user', content: 'build an expense tracker' },
    {
      id: 'a1',
      role: 'assistant',
      content: [
        { type: 'text', text: "I'll build it." },
        { type: 'tool-call', toolCallId: 'call_1', toolName: 'apply_blueprint', input: { blueprint: {} } },
      ],
    },
    {
      id: 't1',
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: 'call_1', toolName: 'apply_blueprint', output: draftEnvelope }],
    },
    { id: 'a2', role: 'assistant', content: 'Done!' },
  ];

  it('drops the standalone tool row but merges its output onto the assistant call part', () => {
    const out = toUIMessages(rows as never);
    // user, assistant(call), assistant(done) — the `tool` row is not rendered.
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'assistant']);
    const callPart = out[1].parts.find((p) => p.toolCallId === 'call_1');
    expect(callPart).toBeDefined();
    expect((callPart as { output?: unknown }).output).toEqual(draftEnvelope);
    // a finished result terminalizes the call so the chip never reads "Running".
    expect((callPart as { state?: string }).state).toBe('output-available');
  });

  it('marks the call output-error when the tool result reports an error', () => {
    const errRows = [
      {
        id: 'a1',
        role: 'assistant',
        content: [{ type: 'tool-call', toolCallId: 'c_err', toolName: 'add_field', input: {} }],
      },
      {
        id: 't1',
        role: 'tool',
        content: [
          { type: 'tool-result', toolCallId: 'c_err', toolName: 'add_field', output: { ok: false }, errorText: 'boom' },
        ],
      },
    ];
    const out = toUIMessages(errRows as never);
    const callPart = out[0].parts.find((p) => p.toolCallId === 'c_err');
    expect((callPart as { state?: string }).state).toBe('output-error');
    expect((callPart as { errorText?: string }).errorText).toBe('boom');
  });

  it('leaves messages without tool results untouched', () => {
    const plain = [
      { id: 'u1', role: 'user', content: 'hi' },
      { id: 'a1', role: 'assistant', content: 'hello' },
    ];
    const out = toUIMessages(plain as never);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(out[1].parts).toEqual([{ type: 'text', text: 'hello' }]);
  });
});

/**
 * objectui#9233 — `mergeToolResultsInto` used to overwrite the part's `state`
 * unconditionally on every merge, so a rehydrated pending approval reached the
 * chat as Completed and the awaiting-approval card (gated on
 * `state === 'approval-requested'` in `ChatbotEnhanced`) never rendered on this
 * sub-path. The rewrite itself is load-bearing and stays — the tests at the end
 * of this block pin that half. What must not happen is an APPROVAL state being
 * rewritten by it.
 */
describe('toUIMessages — a merged result must not rewrite an approval state (objectui#9233)', () => {
  const pendingValue = JSON.stringify({
    status: 'pending_approval',
    pendingActionId: 'pa_44',
    toolName: 'action_delete_task',
  });
  /** The shape the server really persists for a tool result on this path. */
  const pendingEnvelope = { type: 'text', value: pendingValue };

  function rowsFor(
    callPart: Record<string, unknown>,
    resultPart: Record<string, unknown>,
  ) {
    return [
      {
        id: 'a1',
        role: 'assistant',
        content: [{ type: 'text', text: 'This needs your approval.' }, callPart],
      },
      { id: 't1', role: 'tool', content: [resultPart] },
    ];
  }

  function mergedCallPart(
    callPart: Record<string, unknown>,
    resultPart: Record<string, unknown>,
  ) {
    const out = toUIMessages(rowsFor(callPart, resultPart) as never);
    return out[0].parts.find((p) => p.toolCallId === 'c1') as
      | { state?: string; output?: unknown; errorText?: string }
      | undefined;
  }

  it('promotes a merged pending-approval result to approval-requested', () => {
    // The ModelMessage sub-path in full: the assistant row persists a bare
    // `tool-call` with NO state, the RESULT arrives on a separate `tool` row.
    // Merging used to write `output-available` here, which is terminal — and a
    // terminal state is exactly what `partToolState` passes through, so the
    // approval was unrecoverable by the time the mapper ran.
    const part = mergedCallPart(
      { type: 'tool-call', toolCallId: 'c1', toolName: 'action_delete_task', input: {} },
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'action_delete_task',
        output: pendingEnvelope,
      },
    );
    expect(part?.state).toBe('approval-requested');
    // The output is still merged — the fix narrows the STATE rewrite only.
    expect(part?.output).toEqual(pendingEnvelope);
  });

  it('promotes an unwrapped pending envelope too', () => {
    const part = mergedCallPart(
      { type: 'tool-call', toolCallId: 'c1', toolName: 'action_delete_task', input: {} },
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'action_delete_task',
        output: { status: 'pending_approval', pendingActionId: 'pa_45' },
      },
    );
    expect(part?.state).toBe('approval-requested');
  });

  it('leaves a part that ALREADY declares an approval state alone', () => {
    // Assistant rows are not always ModelMessage `tool-call` entries:
    // `contentToParts` passes a persisted UIMessage part through verbatim, so a
    // part can arrive already carrying the approval state the server snapshotted.
    // A later `tool` row must not overwrite it either.
    const responded = mergedCallPart(
      {
        type: 'tool-action_delete_task',
        toolCallId: 'c1',
        toolName: 'action_delete_task',
        state: 'approval-responded',
      },
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'action_delete_task',
        output: { ok: true },
      },
    );
    expect(responded?.state).toBe('approval-responded');

    const requested = mergedCallPart(
      {
        type: 'tool-action_delete_task',
        toolCallId: 'c1',
        toolName: 'action_delete_task',
        state: 'approval-requested',
      },
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'action_delete_task',
        output: { ok: true },
      },
    );
    expect(requested?.state).toBe('approval-requested');
  });

  it('still lets an ERROR result win over a pending envelope', () => {
    // Mirrors the live mapper's `baseState !== 'output-error'` guard: a failed
    // call is not awaiting anybody, and rendering Approve / Reject over it would
    // offer a decision that cannot be carried out.
    const part = mergedCallPart(
      { type: 'tool-call', toolCallId: 'c1', toolName: 'action_delete_task', input: {} },
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'action_delete_task',
        output: pendingEnvelope,
        errorText: 'boom',
      },
    );
    expect(part?.state).toBe('output-error');
    expect(part?.errorText).toBe('boom');
  });

  it('STILL collapses a dangling input state when the result is ordinary', () => {
    // The load-bearing half, pinned so the narrowing above cannot widen into
    // "stop rewriting the state": without this collapse a reloaded conversation
    // shows every tool "Running" forever.
    const part = mergedCallPart(
      {
        type: 'tool-add_field',
        toolCallId: 'c1',
        toolName: 'add_field',
        state: 'input-streaming',
      },
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'add_field',
        output: { status: 'drafted', drafted: [] },
      },
    );
    expect(part?.state).toBe('output-available');
  });
});

describe('aiMessageRowsToServerMessages — flat share rows → ModelMessage shape', () => {
  // The public share endpoint (`/s/:token/messages`) returns the raw, FLAT
  // `ai_messages` columns: an assistant turn's tool CALLS sit in a separate
  // `tool_calls` column, and a `tool` row's RESULTS are a JSON-stringified
  // array in `content`. Mirrors `ObjqlConversationService.toMessage`.
  it('lifts assistant tool_calls into a content array alongside the text', () => {
    const [msg] = aiMessageRowsToServerMessages([
      {
        id: 'a1',
        role: 'assistant',
        content: 'I will build it.',
        tool_calls: JSON.stringify([
          { type: 'tool-call', toolCallId: 'call_1', toolName: 'propose_blueprint', input: {} },
        ]),
      },
    ]);
    expect(msg.content).toEqual([
      { type: 'text', text: 'I will build it.' },
      { type: 'tool-call', toolCallId: 'call_1', toolName: 'propose_blueprint', input: {} },
    ]);
  });

  it('parses a stringified tool-result array back into structured content', () => {
    const result = {
      type: 'tool-result',
      toolCallId: 'call_1',
      toolName: 'propose_blueprint',
      output: { type: 'text', value: '{"status":"blueprint_proposed"}' },
    };
    const [msg] = aiMessageRowsToServerMessages([
      { id: 't1', role: 'tool', tool_call_id: 'call_1', content: JSON.stringify([result]) },
    ]);
    expect(msg.content).toEqual([result]);
  });

  it('reconstructs the FULL flat transcript so toUIMessages recovers the tool output', () => {
    // The end-to-end share path: flat rows → ModelMessage shape → hydrate. The
    // tool RESULT must land back on the assistant CALL part, or the shared
    // transcript loses its proposed-plan / draft card (the original bug).
    const envelope = { type: 'text', value: '{"status":"blueprint_proposed"}' };
    const rows = aiMessageRowsToServerMessages([
      { id: 'u1', role: 'user', content: '帮我开发一个mes' },
      {
        id: 'a1',
        role: 'assistant',
        content: '我来帮您开发一个MES。',
        tool_calls: JSON.stringify([
          { type: 'tool-call', toolCallId: 'call_1', toolName: 'propose_blueprint', input: {} },
        ]),
      },
      {
        id: 't1',
        role: 'tool',
        tool_call_id: 'call_1',
        content: JSON.stringify([
          { type: 'tool-result', toolCallId: 'call_1', toolName: 'propose_blueprint', output: envelope },
        ]),
      },
    ]);
    const out = toUIMessages(rows);
    // The `tool` row is merged away — user + assistant only.
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant']);
    const callPart = out[1].parts.find((p) => p.toolCallId === 'call_1');
    expect((callPart as { output?: unknown }).output).toEqual(envelope);
    expect((callPart as { state?: string }).state).toBe('output-available');
  });

  it('falls back to a synthetic tool-result for legacy plain-string tool rows', () => {
    const [msg] = aiMessageRowsToServerMessages([
      { id: 't1', role: 'tool', tool_call_id: 'call_9', content: 'plain old string output' },
    ]);
    expect(msg.content).toEqual([
      {
        type: 'tool-result',
        toolCallId: 'call_9',
        toolName: 'unknown',
        output: { type: 'text', value: 'plain old string output' },
      },
    ]);
  });
});

describe('toUIMessages — the turn the server stamped (objectstack#31865)', () => {
  it('carries each row\'s turnId, null included, and adds none to a row without one', () => {
    const out = toUIMessages([
      { id: 'row-1', role: 'user', content: 'How many open deals?', turnId: 'turn-9' },
      { id: 'row-2', role: 'assistant', content: 'There are 12 open deals.', turnId: 'turn-9' },
      { id: 'row-3', role: 'assistant', content: 'Stored with no turn.', turnId: null },
      { id: 'row-4', role: 'assistant', content: 'Written before turns existed.' },
    ]);
    expect(out.map((m) => [m.id, m.turnId])).toEqual([
      ['row-1', 'turn-9'],
      ['row-2', 'turn-9'],
      ['row-3', null],
      ['row-4', undefined],
    ]);
    expect('turnId' in out[3]).toBe(false);
  });
});

/**
 * objectstack#39283 — the store writes one assistant row per step of an
 * answer, each stamped with the turn's `turnId`, plus a `tool` row with each
 * step's results. The rows below are that shape, as the conversation routes
 * return it: a step row's `content` is the store's `(called …)` placeholder
 * text and its tool calls; the answer row is text only.
 */
interface StoredRow {
  id: string;
  role: string;
  content: unknown;
  turnId?: string;
  turnEnd?: unknown;
}

function storedTurn(turnId: string | undefined, rounds: string[][], answer: string | undefined, tag = 's') {
  const stamp = turnId === undefined ? {} : { turnId };
  const rows: StoredRow[] = [];
  rounds.forEach((tools, r) => {
    const calls = tools.map((toolName, c) => ({
      type: 'tool-call',
      toolCallId: `${tag}${r}-${c}`,
      toolName,
      input: { round: r },
    }));
    rows.push({
      id: `${tag}-a${r}`,
      role: 'assistant',
      content: [{ type: 'text', text: `(called ${tools.join(', ')})` }, ...calls],
      ...stamp,
    });
    rows.push({
      id: `${tag}-t${r}`,
      role: 'tool',
      content: calls.map((call) => ({
        type: 'tool-result',
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        output: { type: 'json', value: { round: r, id: call.toolCallId } },
      })),
      ...stamp,
    });
  });
  if (answer !== undefined) rows.push({ id: `${tag}-answer`, role: 'assistant', content: answer, ...stamp });
  return rows;
}

/** The card's turn: one `query_records` round, one round of five parallel `aggregate_data`, then thirteen single ones. */
const FIFTEEN_ROUNDS = [
  ['query_records'],
  Array.from({ length: 5 }, () => 'aggregate_data'),
  ...Array.from({ length: 13 }, () => ['aggregate_data']),
];

const toolParts = (message: HydratedUIMessage) =>
  message.parts.filter((part) => part.type.startsWith('tool-'));
const textParts = (message: HydratedUIMessage) =>
  message.parts.filter((part) => part.type === 'text').map((part) => part.text);

describe('toUIMessages — one stored turn is one answer (objectstack#39283)', () => {
  it('folds 15 step rows of one turn and their answer into ONE assistant message whose tools fold to 2 steps', () => {
    const out = toUIMessages([
      { id: 'u1', role: 'user', content: 'How are the deals spread?', turnId: 'turn-1' },
      ...storedTurn('turn-1', FIFTEEN_ROUNDS, 'Deals are spread across 4 stages.'),
    ]);
    expect(out.map((m) => [m.role, m.id, m.turnId])).toEqual([
      ['user', 'u1', 'turn-1'],
      // The first stored row's id: the answer starts where its turn's rows start.
      ['assistant', 's-a0', 'turn-1'],
    ]);
    const answer = out[1];
    const tools = toolParts(answer);
    // Every call of the turn, in call order, each with the result its `tool` row carried.
    expect(tools).toHaveLength(19);
    expect(tools.map((part) => part.toolCallId)).toEqual(
      FIFTEEN_ROUNDS.flatMap((round, r) => round.map((_, c) => `s${r}-${c}`)),
    );
    for (const part of tools) {
      expect(part.state).toBe('output-available');
      expect(part.output).toEqual({ type: 'json', value: expect.objectContaining({ id: part.toolCallId }) });
    }
    // The step line folds by tool name: 2 steps, the repeated one ×18.
    const byName = new Map<string, number>();
    for (const part of tools) byName.set(String(part.toolName), (byName.get(String(part.toolName)) ?? 0) + 1);
    expect([...byName]).toEqual([
      ['query_records', 1],
      ['aggregate_data', 18],
    ]);
    // The body is the answer alone, after the tools: no store placeholder rides along.
    expect(textParts(answer)).toEqual(['Deals are spread across 4 stages.']);
    expect(answer.parts[answer.parts.length - 1]).toEqual({ type: 'text', text: 'Deals are spread across 4 stages.' });
  });

  it('keeps a resumed turn\'s continuation a second message: the answer row ends the first', () => {
    const turnEnd = { reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 1, turnId: 'turn-1' };
    const first = storedTurn('turn-1', [['query_records'], ['aggregate_data']], 'Partial: two of four stages read.', 'p');
    const rest = storedTurn('turn-1', [['aggregate_data'], ['aggregate_data']], 'All four stages read.', 'r');
    rest[rest.length - 1].turnEnd = turnEnd;
    const out = toUIMessages([{ id: 'u1', role: 'user', content: 'q', turnId: 'turn-1' }, ...first, ...rest]);
    expect(out.map((m) => m.id)).toEqual(['u1', 'p-a0', 'r-a0']);
    expect(textParts(out[1])).toEqual(['Partial: two of four stages read.']);
    expect(toolParts(out[2]).map((part) => part.toolCallId)).toEqual(['r0-0', 'r1-0']);
    expect(out[2].parts.at(-1)).toMatchObject({ type: 'data-turn-end', data: turnEnd });
  });

  it('folds nothing across turns, and nothing for rows stored with no turnId', () => {
    const out = toUIMessages([
      ...storedTurn('turn-1', [['query_records']], undefined, 'x'),
      ...storedTurn('turn-2', [['aggregate_data']], 'Two.', 'y'),
      ...storedTurn(undefined, [['query_records'], ['aggregate_data']], 'Three.', 'z'),
    ]);
    expect(out.map((m) => m.id)).toEqual(['x-a0', 'y-a0', 'z-a0', 'z-a1', 'z-answer']);
    // A row that folded into nothing is byte-for-byte what it was: its placeholder stays.
    expect(textParts(out[2])).toEqual(['(called query_records)']);
  });

  it('a turn that stopped before its answer keeps ONE placeholder, and a step\'s own words stay in order', () => {
    const stopped = toUIMessages(storedTurn('turn-1', [['query_records'], ['aggregate_data', 'aggregate_data']], undefined));
    expect(stopped).toHaveLength(1);
    expect(textParts(stopped[0])).toEqual(['(called query_records)']);
    expect(toolParts(stopped[0])).toHaveLength(3);

    const rows = storedTurn('turn-1', [['query_records'], ['aggregate_data']], 'Done.');
    rows[2].content = [{ type: 'text', text: 'Now the totals. ' }, ...(rows[2].content as unknown[]).slice(1)];
    const narrated = toUIMessages(rows);
    expect(narrated).toHaveLength(1);
    expect(textParts(narrated[0])).toEqual(['Now the totals. ', 'Done.']);
  });
});
