// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41985 carried onto the agent's Test run tab (#41899): the page's own
 * "a draft is pending" fact reaches the panel, so the version choice shows
 * only while a draft is pending.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AiAgentBackgroundSchema, AiAgentRunErrorSchema } from '@objectstack/spec/api';
// The activation read loads this lazily; paid here, during collection.
import '@objectstack/spec/identity';
import { useAgentItemTabs } from './AgentItemTabs';
// The tab bodies are lazy; load them during collection.
import './AgentTestPanel';
import './AgentRunsPanel';
import './AgentBackgroundPanel';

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

describe("#42611 the Test run tab and the runs read name the package holding the agent", () => {
  /** Every request the page sends to the agent's run and runs doors: its path tail and query. */
  function agentDoorCalls() {
    const calls: Array<{ tail: string; query: Record<string, string> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://x');
        const tail = /\/ai\/agents\/ticket_summarizer\/(run|runs)$/.exec(url.pathname)?.[1];
        if (tail) calls.push({ tail, query: Object.fromEntries(url.searchParams) });
        return new Response(JSON.stringify({ success: true, data: { runs: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    return calls;
  }

  function HeldTestTab({ baseline, packageId }: { baseline?: Record<string, unknown>; packageId?: string }) {
    const tabs = useAgentItemTabs({ enabled: true, name: 'ticket_summarizer', draft: CUSTOMER, baseline, packageId, activeTab: 'test', selectTab: () => undefined });
    return <div>{tabs.tabs.find((tab) => tab.id === 'test')?.render()}</div>;
  }

  async function runOnce() {
    await screen.findByTestId('agent-test-run', {}, { timeout: 8000 });
    fireEvent.change(screen.getByLabelText(/record of support_ticket/i), { target: { value: 'T-1' } });
    fireEvent.click(screen.getByTestId('agent-test-run'));
  }

  it("the served definition's package goes on the runs read and on the run", async () => {
    const calls = agentDoorCalls();
    render(<HeldTestTab baseline={{ ...CUSTOMER, _packageId: 'com.acme.alpha' }} />);
    await runOnce();
    // The run, then the runs read it ends with: awaited, so no read outlives the test.
    await waitFor(() => expect(calls.map((c) => c.tail)).toEqual(['runs', 'run', 'runs']));
    expect(calls.map((c) => c.query.package)).toEqual(['com.acme.alpha', 'com.acme.alpha', 'com.acme.alpha']);
    expect(calls[1].query).toEqual({ package: 'com.acme.alpha' });
  });

  it("the package the page addresses goes on both, when the served definition carries no `_packageId` (an authored item's layered read)", async () => {
    const calls = agentDoorCalls();
    render(<HeldTestTab baseline={{ ...CUSTOMER }} packageId="com.acme.beta" />);
    await runOnce();
    await waitFor(() => expect(calls.map((c) => c.tail)).toEqual(['runs', 'run', 'runs']));
    expect(calls.map((c) => c.query.package)).toEqual(['com.acme.beta', 'com.acme.beta', 'com.acme.beta']);
  });

  it('a definition no package holds sends none on either (CONTROL)', async () => {
    const calls = agentDoorCalls();
    render(<HeldTestTab baseline={{ ...CUSTOMER }} />);
    await runOnce();
    await waitFor(() => expect(calls.map((c) => c.tail)).toEqual(['runs', 'run', 'runs']));
    expect(calls.filter((c) => 'package' in c.query)).toEqual([]);
  });
});

describe("#42606 a disabled agent: both tabs name the switch that is off, from the page's one ledger read", () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  /** A host that refuses the agent as disabled at every door; `ledger` answers the activation ledger's read. */
  function disabledHost(ledger: () => Response | Promise<Response>) {
    const ledgerReads: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path.endsWith('/data/sys_metadata_activation')) {
          ledgerReads.push(path);
          return ledger();
        }
        if (path.endsWith('/background')) {
          return json(200, {
            success: true,
            data: AiAgentBackgroundSchema.parse({
              agentName: 'ticket_summarizer',
              account: null,
              switch: { enabled: false },
              canChange: true,
              notRunningReason: 'agent_disabled',
            }),
          });
        }
        if (path.endsWith('/run')) {
          return json(409, {
            success: false,
            error: AiAgentRunErrorSchema.parse({ code: 'RESOURCE_CONFLICT', message: 'Agent is disabled', details: { reason: 'agent_disabled' } }),
          });
        }
        return json(200, { success: true, data: { runs: [] } });
      }),
    );
    return ledgerReads;
  }

  const ledgerRow = (active: boolean) => () =>
    json(200, { object: 'sys_metadata_activation', records: [{ metadata_type: 'agent', name: 'ticket_summarizer', active }], hasMore: false });

  function Tab({ id }: { id: 'test' | 'background' }) {
    const tabs = useAgentItemTabs({ enabled: true, name: 'ticket_summarizer', draft: CUSTOMER, baseline: CUSTOMER, activeTab: id, selectTab: () => undefined });
    return <div>{tabs.tabs.find((tab) => tab.id === id)?.render()}</div>;
  }

  /** The words each tab shows for the refusal. */
  async function wordsOf(id: 'test' | 'background') {
    render(<Tab id={id} />);
    if (id === 'background') return screen.findByTestId('agent-background-reason-agent_disabled', {}, { timeout: 8000 });
    await screen.findByTestId('agent-test-run', {}, { timeout: 8000 });
    fireEvent.change(screen.getByLabelText(/record of support_ticket/i), { target: { value: 'T-1' } });
    fireEvent.click(screen.getByTestId('agent-test-run'));
    return screen.findByTestId('agent-run-disabled-hint');
  }

  it.each(['test', 'background'] as const)("%s: the ledger off, this page's switch, and one ledger read", async (id) => {
    const reads = disabledHost(ledgerRow(false));
    const words = await wordsOf(id);
    await waitFor(() => expect(words.textContent).toMatch(/switched off for the whole environment by “Agent switch”/));
    expect(reads).toHaveLength(1);
  });

  it.each(['test', 'background'] as const)('%s: the ledger on, the AI employees page', async (id) => {
    disabledHost(ledgerRow(true));
    const words = await wordsOf(id);
    await waitFor(() => expect(words.textContent).toMatch(/switched off for your organization on the AI employees page/));
  });

  it.each(['test', 'background'] as const)('%s: the ledger not answered yet, then refused, both switches', async (id) => {
    let answer: (res: Response) => void = () => undefined;
    const reads = disabledHost(() => new Promise<Response>((resolve) => (answer = resolve)));
    const words = await wordsOf(id);
    expect(words.textContent).toMatch(/switched off in two places/);
    expect(reads).toHaveLength(1);
    await act(async () => {
      answer(json(403, { success: false, error: { code: 'PERMISSION_DENIED', message: 'Not allowed.' } }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(words.textContent).toMatch(/switched off in two places/);
  });
});
