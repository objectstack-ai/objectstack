// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AgentPreview must not render retired `AgentSchema` keys (objectui#3275).
 *
 * `agent.tools` (objectstack#3894) and `agent.knowledge` (objectstack#3896)
 * are `retiredKey()` tombstones in `@objectstack/spec` 17 — `AgentSchema`
 * rejects each BY NAME, so no draft carrying them can be saved. The preview
 * nevertheless read both off the raw draft and painted a TOOLS chip strip and
 * a `KNOWLEDGE (RAG)` block.
 *
 * That inverted the preview's whole purpose. The two shapes an author can
 * write are (a) spec-valid, which rendered NOTHING in those blocks, and
 * (b) retired, which rendered a full, healthy-looking summary right up until
 * publish refused it. The designer was rewarding the unsaveable draft — the
 * tolerant-consumer failure AGENTS.md #0.1 names, and the reason objectui#3266
 * saw the gallery render LESS after its samples were corrected.
 *
 * These tests pin both directions: a VALID draft renders its capabilities, and
 * a STALE draft renders nothing from the retired keys. The second half matters
 * because the names survive in the spec's tombstone guidance, so a future
 * reader has a plausible-looking reason to "restore" them.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { agentRouteName } from '@object-ui/plugin-chatbot/core';
import {
  AiAgentBackgroundErrorSchema,
  AiAgentBackgroundSchema,
  AiAgentRunErrorSchema,
  AiAgentRunsResponseSchema,
} from '@objectstack/spec/api';
// The activation read (`catalog-activation.ts`) loads this lazily; paid here, during collection, not inside a clocked case.
import '@objectstack/spec/identity';
import { AgentPreview } from './AgentPreview';

/** The session's `manage_metadata` answer, switchable per test (the hook fails open with no provider). */
const canAuthor = vi.hoisted(() => ({ value: true }));
vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => canAuthor.value }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The agent routes, faked by path: a customer agent's page reads its
 * background status on open (#40917), so every render here meets one. Each
 * body is parsed by the contract's own schema first.
 */
const runsPage = (data: unknown) => ({ success: true, data: AiAgentRunsResponseSchema.parse(data) });
const runsFail = (error: unknown) => ({ success: false, error: AiAgentRunErrorSchema.parse(error) });
const backgroundNotConfigured = {
  success: false,
  error: AiAgentBackgroundErrorSchema.parse({ code: 'NOT_IMPLEMENTED', message: 'no background runs' }),
};

function stubRoutes({
  runs = { status: 200, body: runsPage({ runs: [] }) as unknown },
  background = { status: 501, body: backgroundNotConfigured as unknown },
}: { runs?: { status: number; body: unknown }; background?: { status: number; body: unknown } } = {}) {
  const spy = vi.fn(async (input: unknown) => {
    const answer = /\/background$/.test(new URL(String(input), 'http://x').pathname) ? background : runs;
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}

const calls = (spy: ReturnType<typeof stubRoutes>, route: 'runs' | 'background') =>
  spy.mock.calls
    .map((c) => String((c as unknown[])[0]))
    .filter((url) => new URL(url, 'http://x').pathname.endsWith(`/${route}`));

beforeEach(() => {
  stubRoutes();
});

/** Parses clean against `ObjectStackSchema` — mirrors the gallery's sample. */
const VALID_DRAFT = {
  name: 'sales_copilot',
  label: 'Sales Copilot',
  role: 'Assistant for sales reps',
  active: true,
  model: { model: 'gpt-4o', temperature: 0.4, maxTokens: 2048 },
  instructions: 'You are a helpful sales assistant.',
  skills: ['summarize_account', 'draft_email'],
} satisfies Record<string, unknown>;

/** A draft as an author wrote it *before* the removals — both retired keys present. */
const STALE_DRAFT = {
  ...VALID_DRAFT,
  tools: [
    { type: 'objectql', name: 'query_orders' },
    { type: 'http', name: 'lookup_company' },
  ],
  knowledge: { sources: [{ id: 'sales_playbook', type: 'vector' }] },
} satisfies Record<string, unknown>;

function renderPreview(draft: Record<string, unknown>) {
  return render(
    <AgentPreview type="agent" name="sales_copilot" draft={draft} />,
  );
}

describe('AgentPreview renders what a spec-valid agent declares', () => {
  it('renders the skills chips — the whole of an agent capability surface', () => {
    renderPreview(VALID_DRAFT);
    expect(screen.getByText('Capabilities')).toBeTruthy();
    expect(screen.getByText('Skills')).toBeTruthy();
    expect(screen.getByText('summarize_account')).toBeTruthy();
    expect(screen.getByText('draft_email')).toBeTruthy();
  });

  it('keeps persona, model pills and instructions', () => {
    renderPreview(VALID_DRAFT);
    expect(screen.getByText('Sales Copilot')).toBeTruthy();
    expect(screen.getByText('sales_copilot')).toBeTruthy();
    expect(screen.getByText('Assistant for sales reps')).toBeTruthy();
    expect(screen.getByText('gpt-4o')).toBeTruthy();
    expect(screen.getByText('You are a helpful sales assistant.')).toBeTruthy();
  });

  it('never shows a provider, even for a stale draft that still carries one (#37712: the key was retired)', () => {
    renderPreview({ ...VALID_DRAFT, model: { provider: 'anthropic', model: 'gpt-4o' } });
    expect(screen.getByText('gpt-4o')).toBeTruthy();
    expect(screen.queryByText(/anthropic/)).toBeNull();
  });

  it('shows no model pill for a block that names neither, so the environment default is not given a name', () => {
    renderPreview({ ...VALID_DRAFT, model: { temperature: 0.2 } });
    expect(screen.queryByText('gpt-4o')).toBeNull();
    expect(screen.queryByText(/openai/)).toBeNull();
  });

  it('says where tools come from, so the missing TOOLS block is not read as a gap', () => {
    renderPreview(VALID_DRAFT);
    expect(screen.getByText(/tools come from the attached skills/i)).toBeTruthy();
  });

  it('an agent with no skills gets an explicit empty state, not a blank', () => {
    renderPreview({ ...VALID_DRAFT, skills: [] });
    expect(screen.getByText(/no skills attached/i)).toBeTruthy();
  });
});

describe('AgentPreview renders nothing from retired AgentSchema keys', () => {
  it('paints no TOOLS block for a stale draft carrying `tools`', () => {
    renderPreview(STALE_DRAFT);
    // The chip-list heading is gone with the read...
    expect(screen.queryByText('Tools')).toBeNull();
    // ...and so is every tool name it used to advertise.
    expect(screen.queryByText('query_orders')).toBeNull();
    expect(screen.queryByText('lookup_company')).toBeNull();
  });

  it('paints no KNOWLEDGE (RAG) block for a stale draft carrying `knowledge`', () => {
    renderPreview(STALE_DRAFT);
    expect(screen.queryByText(/knowledge/i)).toBeNull();
    expect(screen.queryByText('sales_playbook')).toBeNull();
  });

  it('renders the stale draft exactly as if the retired keys were absent', () => {
    const { container: stale } = renderPreview(STALE_DRAFT);
    const staleHtml = stale.innerHTML;
    cleanup();
    const { container: valid } = renderPreview(VALID_DRAFT);
    // The strongest form of "the key is not read": the two drafts differ only
    // by `tools`/`knowledge`, so identical output proves neither reaches the DOM.
    // The run tabs' generated element ids differ per mount, so they are blanked.
    const unId = (html: string) => html.replace(/ (id|aria-controls|aria-labelledby)="[^"]*"/g, '');
    expect(unId(staleHtml)).toBe(unId(valid.innerHTML));
  });
});

/**
 * "Try in chat" (objectui#10640).
 *
 * The link was the plain anchor `/console/ai/agents/NAME/chat`. The console
 * declares no path beginning with `/console`, so its root catch-all sent the
 * author home. It now points at the chat route the console declares,
 * `/ai/:agent`, asking for a new chat. That the URL reaches the chat page
 * through the console's REAL root route table is pinned in `apps/console`
 * (`App.agentChatLink-10640.test.tsx`); these pins hold the link.
 *
 * The preview runs inside a real `MemoryRouter`, under the same
 * `/apps/:appName/*` shape the console mounts `ResourceEditPage` at.
 */
describe('AgentPreview "Try in chat" link (objectui#10640) — platform agents only (#40905)', () => {
  function renderAt(
    url: string,
    { basename, name = 'ask' }: { basename?: string; name?: string } = {},
  ) {
    const preview = <AgentPreview type="agent" name={name} draft={{ ...VALID_DRAFT, name }} />;
    return render(
      <MemoryRouter basename={basename} initialEntries={[url]}>
        <Routes>
          <Route path="/apps/:appName/*" element={preview} />
          <Route path="*" element={preview} />
        </Routes>
      </MemoryRouter>,
    );
  }

  const link = () => screen.getByRole('link', { name: /try in chat/i });
  const target = () => new URL(link().getAttribute('href') ?? '', 'http://console.test');

  it("points at the agent's chat route, /ai/:agent", () => {
    renderAt('/apps/studio/metadata/agent/ask');
    expect(target().pathname).toBe('/ai/ask');
  });

  it('asks the chat page for a new conversation, as its title promises', () => {
    renderAt('/apps/studio/metadata/agent/ask');
    expect(target().searchParams.get('new')).toBe('1');
    expect(link().getAttribute('title')).toMatch(/in a new chat/i);
  });

  it('routes a built-in agent by the friendly segment `agentRouteName` builds', () => {
    renderAt('/apps/studio/metadata/agent/metadata_assistant', { name: 'metadata_assistant' });
    expect(target().pathname).toBe(`/ai/${agentRouteName('metadata_assistant')}`);
    expect(target().pathname).toBe('/ai/build');
  });

  it('carries no app segment: the chat route is app-less, whichever app the author is in', () => {
    renderAt('/apps/com.acme.crm/metadata/agent/ask');
    expect(target().pathname).toBe('/ai/ask');
  });

  it('is still drawn on a route that names no app (Studio design surface)', () => {
    renderAt('/studio/com.acme.crm/automations');
    expect(target().pathname).toBe('/ai/ask');
  });

  it("applies the router's basename, so a console mounted under /_console stays inside it", () => {
    renderAt('/_console/apps/studio/metadata/agent/ask', { basename: '/_console' });
    expect(target().pathname).toBe('/_console/ai/ask');
  });

  it('still opens in a new tab', () => {
    renderAt('/apps/studio/metadata/agent/ask');
    expect(link().getAttribute('target')).toBe('_blank');
    expect(link().getAttribute('rel')).toBe('noreferrer');
  });

  it('draws no link for a customer agent: chat does not offer one (ADR-0164)', () => {
    renderAt('/apps/studio/metadata/agent/sales_copilot', { name: 'sales_copilot' });
    expect(screen.getByText('Sales Copilot')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /try in chat/i })).toBeNull();
  });

  it('draws no link, and does not throw, with no router above it (the designer gallery)', () => {
    render(<AgentPreview type="agent" name="ask" draft={{ ...VALID_DRAFT, name: 'ask' }} />);
    expect(screen.getByText('Sales Copilot')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /try in chat/i })).toBeNull();
  });
});

describe('#40905 AgentPreview — the run tabs of a customer agent', () => {
  const CUSTOMER = { ...VALID_DRAFT, name: 'ticket_summarizer', label: 'Ticket Summarizer', writeBack: { object: 'support_ticket', field: 'ai_summary' } };

  afterEach(() => {
    canAuthor.value = true;
  });

  it('offers Overview, Test run, Runs and Background to an administrator, and reads no runs until a run tab opens', async () => {
    const spy = stubRoutes();
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Test run', 'Runs', 'Background']);
    expect(screen.getByText('Writes to: support_ticket › ai_summary')).toBeTruthy();
    expect(calls(spy, 'runs')).toHaveLength(0);

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Test run' }), { button: 0 });
    expect(await screen.findByTestId('agent-runs-empty')).toBeTruthy();
    expect(calls(spy, 'runs')).toHaveLength(1);
    expect(calls(spy, 'runs')[0]).toMatch(/\/ai\/agents\/ticket_summarizer\/runs\?limit=50$/);
    expect(screen.getByTestId('agent-test-run')).toBeTruthy();
  });

  it('greys the test run up front when the probe answers 501', async () => {
    stubRoutes({ runs: { status: 501, body: runsFail({ code: 'NOT_IMPLEMENTED', message: 'no AI service' }) } });
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Test run' }), { button: 0 });
    expect(await screen.findByTestId('agent-run-not-configured')).toBeTruthy();
    expect((screen.getByTestId('agent-test-run') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows no run tabs to a session without manage_metadata, and reads nothing', () => {
    canAuthor.value = false;
    const spy = stubRoutes();
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} />);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByText('Ticket Summarizer')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });

  it('shows no run tabs on a platform agent, nor before the agent is saved', () => {
    const spy = stubRoutes();
    const { unmount } = render(<AgentPreview type="agent" name="ask" draft={{ ...CUSTOMER, name: 'ask' }} />);
    expect(screen.queryByRole('tab')).toBeNull();
    unmount();
    render(<AgentPreview type="agent" name="" draft={CUSTOMER} />);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('#41985 the test run offers the draft only when the page says a draft is pending', async () => {
    const { unmount } = render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Test run' }), { button: 0 });
    await screen.findByTestId('agent-test-run');
    expect(screen.queryByTestId('agent-test-version')).toBeNull();
    unmount();

    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} hasDraft />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Test run' }), { button: 0 });
    await screen.findByTestId('agent-test-run');
    expect(screen.getByTestId('agent-test-version').textContent).toContain('Draft (unpublished changes)');
  });
});

describe('#40917 AgentPreview — the Background tab', () => {
  const CUSTOMER = { ...VALID_DRAFT, name: 'ticket_summarizer', label: 'Ticket Summarizer', writeBack: { object: 'support_ticket', field: 'ai_summary' } };
  const PUBLISHED = { ...CUSTOMER, trigger: { on: 'update' } };
  const background = (over: Record<string, unknown> = {}) => ({
    success: true,
    data: AiAgentBackgroundSchema.parse({
      agentName: 'ticket_summarizer',
      account: null,
      switch: { enabled: true },
      notRunningReason: 'no_account',
      canChange: true,
      ...over,
    }),
  });

  it('reads the background status once on open, and says "Not running" on the tab when it is idle', async () => {
    const spy = stubRoutes({ background: { status: 200, body: background() } });
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} baseline={PUBLISHED} />);
    expect(await screen.findByTestId('agent-background-tab-idle')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Background/ }).textContent).toBe('BackgroundNot running');
    expect(calls(spy, 'background')).toHaveLength(1);
    expect(calls(spy, 'background')[0]).toMatch(/\/ai\/agents\/ticket_summarizer\/background$/);
    expect(calls(spy, 'runs')).toHaveLength(0);
  });

  it('says nothing on the tab while the agent runs in the background', async () => {
    const spy = stubRoutes({
      background: {
        status: 200,
        body: background({
          notRunningReason: undefined,
          account: { id: 'usr_ai', name: 'Ticket AI', owner: { id: 'usr_1', name: 'Elon' }, permissionSets: [], state: 'ok' },
        }),
      },
    });
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} baseline={PUBLISHED} />);
    await vi.waitFor(() => expect(calls(spy, 'background')).toHaveLength(1));
    // Let the answer land before reading the tab.
    await screen.findByRole('tab', { name: 'Background' });
    expect(screen.queryByTestId('agent-background-tab-idle')).toBeNull();
  });

  it('says "Not running" on an environment without background runs', async () => {
    stubRoutes();
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} />);
    expect(await screen.findByTestId('agent-background-tab-idle')).toBeTruthy();
  });

  it('#41751 reads the status again when the person comes back to the page, only while the Background tab is shown', async () => {
    const spy = stubRoutes({ background: { status: 200, body: background() } });
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} baseline={PUBLISHED} />);
    await screen.findByTestId('agent-background-tab-idle');
    expect(calls(spy, 'background')).toHaveLength(1);
    // Another tab shown: coming back reads nothing.
    fireEvent.focus(window);
    fireEvent(document, new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls(spy, 'background')).toHaveLength(1);
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Background/ }), { button: 0 });
    await screen.findByTestId('agent-background-panel');
    await vi.waitFor(() => expect(calls(spy, 'background')).toHaveLength(2));
    fireEvent.focus(window);
    await vi.waitFor(() => expect(calls(spy, 'background')).toHaveLength(3));
    expect(calls(spy, 'background')[2]).toMatch(/\/ai\/agents\/ticket_summarizer\/background$/);
  });

  it('#41751 keeps the status shown when a re-read fails', async () => {
    stubRoutes({ background: { status: 200, body: background() } });
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} baseline={PUBLISHED} />);
    await screen.findByTestId('agent-background-tab-idle');
    const spy = stubRoutes({ background: { status: 500, body: { success: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } } } });
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Background/ }), { button: 0 });
    await vi.waitFor(() => expect(calls(spy, 'background')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('agent-background-reason-no_account')).toBeTruthy();
    expect(screen.queryByTestId('agent-background-unreadable')).toBeNull();
  });

  it('opens the panel on the published trigger, and reads the status again', async () => {
    const spy = stubRoutes({ background: { status: 200, body: background() } });
    render(<AgentPreview type="agent" name="ticket_summarizer" draft={CUSTOMER} baseline={PUBLISHED} />);
    await screen.findByTestId('agent-background-tab-idle');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Background/ }), { button: 0 });
    expect(await screen.findByTestId('agent-background-panel')).toBeTruthy();
    expect(screen.getByTestId('agent-background-reason-no_account').textContent).toContain('no AI service account is bound');
    await vi.waitFor(() => expect(calls(spy, 'background')).toHaveLength(2));
    expect(calls(spy, 'runs')).toHaveLength(0);
  });
});
