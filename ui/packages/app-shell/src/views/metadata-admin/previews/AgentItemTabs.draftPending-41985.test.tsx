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

  type Page = Partial<Pick<Parameters<typeof useAgentItemTabs>[0], 'draft' | 'baseline' | 'hasDraft'>>;

  function Tab({ id, page }: { id: 'test' | 'background'; page?: Page }) {
    const tabs = useAgentItemTabs({ enabled: true, name: 'ticket_summarizer', draft: CUSTOMER, baseline: CUSTOMER, ...page, activeTab: id, selectTab: () => undefined });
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

  const INACTIVE = { ...CUSTOMER, active: false };

  /** Run the open Test run tab once and answer the hint under its refusal. */
  async function runHint(version: 'published' | 'draft' = 'published') {
    await screen.findByTestId('agent-test-run', {}, { timeout: 8000 });
    if (version === 'draft') fireEvent.click(screen.getByRole('button', { name: /draft/i }));
    fireEvent.change(screen.getByLabelText(/record of support_ticket/i), { target: { value: 'T-1' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('agent-test-run'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return screen.findByTestId('agent-run-disabled-hint');
  }

  it('Test run, a published run: the published definition says inactive, whatever the form holds', async () => {
    disabledHost(ledgerRow(true));
    render(<Tab id="test" page={{ baseline: INACTIVE, draft: CUSTOMER }} />);
    expect((await runHint()).textContent).toMatch(/^“Active” is off in the published version\. Turn it on in the form/);
  });

  it('Test run, a published run: both off, both named', async () => {
    disabledHost(ledgerRow(false));
    render(<Tab id="test" page={{ baseline: INACTIVE, draft: INACTIVE }} />);
    const hint = await runHint();
    await waitFor(() => expect(hint.textContent).toMatch(/“Active” is off in the published version, and “Agent switch”/));
  });

  it('Test run, a published run: Active switched off in the form alone is not a cause', async () => {
    disabledHost(ledgerRow(true));
    render(<Tab id="test" page={{ baseline: CUSTOMER, draft: INACTIVE }} />);
    const hint = await runHint();
    await waitFor(() => expect(hint.textContent).toMatch(/switched off for your organization on the AI employees page/));
  });

  it('Test run, a draft run: the saved draft says inactive, though the published definition is active', async () => {
    disabledHost(ledgerRow(true));
    render(<Tab id="test" page={{ baseline: CUSTOMER, draft: INACTIVE, hasDraft: true }} />);
    expect((await runHint('draft')).textContent).toMatch(/^“Active” is off in the draft\. Turn it on in the form/);
  });

  it('Test run, a draft run of an agent never published', async () => {
    disabledHost(ledgerRow(true));
    // The page's first render holds an empty buffer; its load installs the draft.
    const view = render(<Tab id="test" page={{ baseline: undefined, draft: { name: 'ticket_summarizer' } }} />);
    view.rerender(<Tab id="test" page={{ baseline: undefined, draft: INACTIVE, hasDraft: true }} />);
    expect((await runHint('draft')).textContent).toMatch(/^“Active” is off in the draft\. Turn it on in the form/);
  });

  it.each([
    ['on', INACTIVE, CUSTOMER],
    ['off', CUSTOMER, INACTIVE],
  ] as const)('Test run, a draft run: Active switched %s in the form and not saved, no cause is claimed; put back, it is', async (_to, saved, edited) => {
    disabledHost(ledgerRow(true));
    const at = (draft: Record<string, unknown>) => <Tab id="test" page={{ baseline: CUSTOMER, draft, hasDraft: true }} />;
    const view = render(at(saved));
    view.rerender(at({ ...edited }));
    expect((await runHint('draft')).textContent).toMatch(/can be switched off in three places/);
    view.rerender(at({ ...saved }));
    await runHint('draft');
    await waitFor(() =>
      expect(screen.getByTestId('agent-run-disabled-hint').textContent).toMatch(
        saved === INACTIVE ? /“Active” is off in the draft/ : /on the AI employees page/,
      ),
    );
  });

  it('Test run, a draft run: a save that leaves a draft is the new reading', async () => {
    disabledHost(ledgerRow(true));
    const view = render(<Tab id="test" page={{ baseline: CUSTOMER, draft: CUSTOMER, hasDraft: true }} />);
    view.rerender(<Tab id="test" page={{ baseline: CUSTOMER, draft: INACTIVE, hasDraft: true }} />);
    // The save's re-read installs a new published definition and the stored draft.
    view.rerender(<Tab id="test" page={{ baseline: { ...CUSTOMER }, draft: { ...INACTIVE }, hasDraft: true }} />);
    expect((await runHint('draft')).textContent).toMatch(/^“Active” is off in the draft/);
  });

  it('Test run: the published definition not read, no cause is claimed even with the ledger off', async () => {
    disabledHost(ledgerRow(false));
    render(<Tab id="test" page={{ baseline: undefined }} />);
    expect((await runHint()).textContent).toMatch(/can be switched off in three places/);
  });

  it('Background keeps the words it has: an inactive definition has a reason of its own there', async () => {
    disabledHost(ledgerRow(true));
    render(<Tab id="background" page={{ baseline: INACTIVE, draft: INACTIVE }} />);
    const words = await screen.findByTestId('agent-background-reason-agent_disabled', {}, { timeout: 8000 });
    await waitFor(() => expect(words.textContent).toMatch(/switched off for your organization on the AI employees page/));
  });
});
