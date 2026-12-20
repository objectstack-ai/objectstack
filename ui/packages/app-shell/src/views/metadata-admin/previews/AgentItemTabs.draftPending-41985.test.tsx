// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41985 carried onto the agent's Test run tab (#41899): the page's own
 * "a draft is pending" fact reaches the panel, so the version choice shows
 * only while a draft is pending.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
// The activation read loads this lazily; paid here, during collection.
import '@objectstack/spec/identity';
import { useAgentItemTabs } from './AgentItemTabs';
// The tab bodies are lazy; load them during collection.
import './AgentTestPanel';
import './AgentRunsPanel';

const canAuthor = vi.hoisted(() => ({ value: true }));
vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => canAuthor.value }));

const CUSTOMER = {
  name: 'ticket_summarizer',
  label: 'Ticket Summarizer',
  instructions: 'Summarize tickets.',
  skills: ['summarize'],
  writeBack: { object: 'support_ticket', field: 'ai_summary' },
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function TestTab({ hasDraft }: { hasDraft?: boolean }) {
  const tabs = useAgentItemTabs({ enabled: true, name: 'ticket_summarizer', draft: CUSTOMER, hasDraft, activeTab: 'test', selectTab: () => undefined });
  const test = tabs.tabs.find((tab) => tab.id === 'test');
  return <div>{test?.render()}</div>;
}

describe('#41985 the Test run tab offers the draft only when the page says a draft is pending', () => {
  it('no draft pending: no version choice', async () => {
    render(<TestTab />);
    await screen.findByTestId('agent-test-run', {}, { timeout: 8000 });
    expect(screen.queryByTestId('agent-test-version')).toBeNull();
  });

  it('a draft pending: the version choice shows', async () => {
    render(<TestTab hasDraft />);
    await screen.findByTestId('agent-test-run', {}, { timeout: 8000 });
    expect(screen.getByTestId('agent-test-version').textContent).toContain('Draft (unpublished changes)');
  });
});
