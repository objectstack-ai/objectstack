// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `getToolState` — the activity chip's state for one tool invocation, read
// from the invocation's own lifecycle state (or, for a legacy invocation that
// carries none, from whether it holds a result or an error).

import { describe, it, expect } from 'vitest';
import { getToolState } from './ChatbotEnhanced';

describe('getToolState', () => {
  it('a returned tool → completed', () => {
    expect(
      getToolState({
        toolCallId: 't1',
        toolName: 'query_records',
        result: { records: [] },
      }),
    ).toBe('completed');
  });

  it('an errored or denied tool → failed; a running one → running', () => {
    expect(getToolState({ toolCallId: 't2', toolName: 'x', errorText: 'boom' })).toBe('failed');
    expect(getToolState({ toolCallId: 't3', toolName: 'x', state: 'output-denied' })).toBe('failed');
    expect(getToolState({ toolCallId: 't4', toolName: 'x' })).toBe('running');
  });

  it('an explicit approval-requested or approval-responded state → awaiting', () => {
    expect(
      getToolState({ toolCallId: 't5', toolName: 'x', state: 'approval-requested', result: undefined }),
    ).toBe('awaiting');
    expect(getToolState({ toolCallId: 't6', toolName: 'x', state: 'approval-responded' })).toBe('awaiting');
  });
});

// objectstack#41702 — a flow action whose run paused on a screen returned, but
// is not done: someone still has to fill in the form. Its step waits instead
// of reading 「已完成」, while a run that finished still reads completed.
describe('getToolState — a flow action run paused on a form', () => {
  const screen = { nodeId: 'collect', title: 'New Assignee', fields: [{ name: 'owner', type: 'lookup' }] };

  it('the host action door answer (the run, bare) → awaiting-form', () => {
    expect(
      getToolState({
        toolCallId: 'p1',
        toolName: 'run_action',
        state: 'output-available',
        result: { success: true, status: 'paused', runId: 'run-1', screen },
      }),
    ).toBe('awaiting-form');
  });

  it('the run_action envelope (the run under `result`), also as a text part → awaiting-form', () => {
    const envelope = {
      ok: true,
      action: 'reassign',
      objectName: 'crm_task',
      recordId: 'task-7',
      result: { success: true, status: 'paused', runId: 'run-1', screen },
    };
    expect(
      getToolState({ toolCallId: 'p2', toolName: 'run_action', state: 'output-available', result: envelope }),
    ).toBe('awaiting-form');
    expect(
      getToolState({
        toolCallId: 'p3',
        toolName: 'run_action',
        state: 'output-available',
        result: { type: 'text', value: JSON.stringify(envelope) },
      }),
    ).toBe('awaiting-form');
  });

  it('a completed run, and a run paused on a node with no screen → completed', () => {
    expect(
      getToolState({
        toolCallId: 'c1',
        toolName: 'run_action',
        state: 'output-available',
        result: { ok: true, action: 'reassign', objectName: 'crm_task', result: { success: true, status: 'completed' } },
      }),
    ).toBe('completed');
    expect(
      getToolState({
        toolCallId: 'c2',
        toolName: 'run_action',
        state: 'output-available',
        result: { success: true, status: 'paused', runId: 'run-2' },
      }),
    ).toBe('completed');
  });
});
