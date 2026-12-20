// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42437 — the console's AI surface hands the agent catalog read
 * the adapter's record page reads as what to let go first (`refreshAfter`),
 * so a catalog refreshed past its lifetime leaves after the record a person
 * opened has answered. A host adapter without record page reads refreshes at
 * once (`refreshAfter` answers nothing to wait for).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAgents } from '@object-ui/plugin-chatbot/core';
import { useAdapter } from '../../providers/AdapterProvider.js';
import { useAiSurfaceEnabled } from '../useAiSurface';

vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: vi.fn(),
}));
vi.mock('../../providers/AdapterProvider.js', () => ({ useAdapter: vi.fn() }));
const mockAgents = vi.mocked(useAgents);
const mockAdapter = vi.mocked(useAdapter);

afterEach(() => {
  mockAgents.mockReset();
  mockAdapter.mockReset();
});

const answered = () => ({ agents: [], isLoading: false, error: undefined, refetch: vi.fn(), settled: true });

describe('useAiSurfaceEnabled lets the record page read go first (objectstack#42437)', () => {
  it('passes refreshAfter, which waits for the adapter\'s record page reads', async () => {
    const recordPagesAnswered = vi.fn(() => Promise.resolve());
    mockAdapter.mockReturnValue({ recordPagesAnswered } as never);
    mockAgents.mockReturnValue(answered());
    renderHook(() => useAiSurfaceEnabled());
    const options = mockAgents.mock.calls.at(-1)![0]!;
    expect(typeof options.refreshAfter).toBe('function');
    expect(recordPagesAnswered).not.toHaveBeenCalled();
    await options.refreshAfter!();
    expect(recordPagesAnswered).toHaveBeenCalledTimes(1);
  });

  it('an adapter without record page reads leaves nothing to wait for', () => {
    mockAdapter.mockReturnValue({} as never);
    mockAgents.mockReturnValue(answered());
    renderHook(() => useAiSurfaceEnabled());
    expect(mockAgents.mock.calls.at(-1)![0]!.refreshAfter!()).toBeUndefined();
  });

  it('keeps one refreshAfter across renders with the same adapter', () => {
    const adapter = { recordPagesAnswered: vi.fn(() => Promise.resolve()) };
    mockAdapter.mockReturnValue(adapter as never);
    mockAgents.mockReturnValue(answered());
    const { rerender } = renderHook(() => useAiSurfaceEnabled());
    rerender();
    const calls = mockAgents.mock.calls;
    expect(calls.at(-1)![0]!.refreshAfter).toBe(calls[0][0]!.refreshAfter);
  });
});
