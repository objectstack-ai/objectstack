/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40245 — with `streamRounds` a round's text is on screen before
 * it is known whether the round answers or goes on to call tools. Text the
 * server then marks as narration leaves the answer, joins the turn's steps,
 * and is not sent back.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { ROUND_NARRATION_PROVIDER_METADATA } from '@objectstack/spec/ai';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { withoutNarration } from '../chat/roundNarration';
import { uiMessageToChatMessage } from '../mapMessages';
import { useObjectChat } from '../useObjectChat';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOTE = 'Let me look that up.';
const narration = { type: 'text', text: NOTE, providerMetadata: ROUND_NARRATION_PROVIDER_METADATA };
const answer = { type: 'text', text: 'Ten days.' };
const tool = (state: string) => ({ type: 'tool-search_knowledge', toolCallId: 't1', state, input: {} });
const map = (parts: unknown[], streaming = false) =>
  uiMessageToChatMessage({ id: 'a', role: 'assistant', parts } as never, { streaming });

describe('round narration', () => {
  it('text with no mark yet is the answer, as it streams', () => {
    const out = map([{ type: 'text', text: 'Let me' }], true);
    expect(out.content).toBe('Let me');
    expect(out.narration).toBeUndefined();
  });

  it('marked text leaves the answer, and does not move a chart drawn before the answer', () => {
    const chart = {
      type: 'data-chart',
      id: 'c1',
      data: { type: 'chart', chartType: 'bar', xAxisKey: 'k', series: [{ dataKey: 'n' }], data: [{ k: 'a', n: 1 }] },
    };
    const out = map([narration, tool('output-available'), chart, answer]);
    expect(out.content).toBe('Ten days.');
    expect(out.narration).toEqual([NOTE]);
    expect(out.charts?.[0]?.textOffset).toBe(0);
  });

  it('is drawn once, with the steps, while a tool runs', () => {
    render(<ChatbotEnhanced messages={[map([narration, tool('input-available')], true)]} isLoading />);
    expect(screen.getByTestId('tool-phase-narration')).toHaveTextContent(NOTE);
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
  });

  it('is not sent back to the agent; a message without it is passed on as it is', () => {
    const plain = { id: 'b', parts: [answer] };
    const sent = withoutNarration([{ id: 'a', parts: [narration, answer] }, plain]);
    expect(sent[0]).toEqual({ id: 'a', parts: [answer] });
    expect(sent[1]).toBe(plain);
  });

  it('through the real chat runtime: the request asks for live rounds, and the marked text ends up outside the answer', async () => {
    const frames = [
      { type: 'start' },
      { type: 'text-start', id: '0' },
      { type: 'text-delta', id: '0', delta: NOTE },
      { type: 'text-end', id: '0', providerMetadata: ROUND_NARRATION_PROVIDER_METADATA },
      { type: 'text-start', id: '1' },
      { type: 'text-delta', id: '1', delta: 'Ten days.' },
      { type: 'text-end', id: '1' },
      { type: 'finish' },
    ];
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
    }));
    const { result } = renderHook(() => useObjectChat({ api: '/api/v1/ai/agents/ask/chat', conversationId: 'c1' }));
    const ask = async (text: string, count: number) => {
      await act(async () => { result.current.sendMessage(text); });
      await waitFor(() => {
        expect(result.current.messages).toHaveLength(count);
        expect(result.current.isLoading).toBe(false);
      });
    };
    await ask('How much leave?', 2);
    expect(bodies[0]!.streamRounds).toBe(true);
    expect(result.current.messages[1]!.content).toBe('Ten days.');
    await ask('And for part-timers?', 4);
    expect(JSON.stringify(bodies[1]!.messages)).toContain('Ten days.');
    expect(JSON.stringify(bodies[1]!.messages)).not.toContain(NOTE);
  });
});
