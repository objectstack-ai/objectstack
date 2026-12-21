// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41776 (ruling Q2 A) — a record's activity row links the AI
 * employee run it names to the agent's Runs tab, at that run. The address is
 * `agentRunAddress`; the Runs list picks the run out (`focusRunId`), and says
 * so when the run is not among the runs loaded. The console's link host
 * offers the link only to a caller who may author metadata, the caller the
 * Runs tab is served to.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AiAgentRun } from '@objectstack/spec/api';
import { AgentRunLinkContext } from '@object-ui/react';
import { AgentRunsPanel } from './AgentRunsPanel';
import { agentRunAddress, readAgentRunFocus } from './agentRunAddress';
import { AgentRunLinkHost } from '../../agentRunLinkHost';
import type { AgentRunsState } from './agent-run-api';

const canAuthor = vi.hoisted(() => ({ value: true }));
const permissionsLoaded = vi.hoisted(() => ({ value: true }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown> & { usePermissions: () => Record<string, unknown> }>();
  return { ...actual, usePermissions: () => ({ ...actual.usePermissions(), isLoaded: permissionsLoaded.value }) };
});
vi.mock('../../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => canAuthor.value,
}));

afterEach(() => {
  cleanup();
  canAuthor.value = true;
  permissionsLoaded.value = true;
});

const run = (id: string): AiAgentRun => ({
  id,
  agentName: 'ticket_summarizer',
  version: 'published',
  object: 'support_ticket',
  recordId: `T-${id}`,
  field: 'ai_summary',
  startedBy: { id: 'usr_1', name: 'Dev Admin' },
  startedAt: '2026-12-12T10:41:00.000Z',
  durationMs: 4200,
  status: 'succeeded',
  dryRun: false,
  writeBack: 'written',
});

const ready = (runs: AiAgentRun[]): AgentRunsState => ({ status: 'ready', runs, loadingMore: false });

describe('the address of one AI employee run (objectstack#41776)', () => {
  it('opens the agent on the cross-package leg at its Runs tab with the run picked out', () => {
    expect(agentRunAddress('ticket_summarizer', 'run_try_7')).toBe(
      '/studio/~all/metadata/agent/ticket_summarizer?tab=runs&agentRun=run_try_7',
    );
    expect(readAgentRunFocus('?tab=runs&agentRun=run_try_7')).toBe('run_try_7');
    expect(readAgentRunFocus('?tab=runs')).toBeNull();
    expect(readAgentRunFocus('?agentRun=%20')).toBeNull();
  });
});

describe('the Runs list picks out the run the page was opened at', () => {
  it('marks that run in the table and the stacked list, and only that run', () => {
    render(<AgentRunsPanel state={ready([run('a'), run('b'), run('c')])} variant="full" focusRunId="b" />);
    const marked = Array.from(document.querySelectorAll('[data-agent-run-focused]'));
    // One table row and one stacked row (the phone form), both run b.
    expect(marked).toHaveLength(2);
    expect(marked.every((el) => el.textContent?.includes('T-b'))).toBe(true);
    expect(marked.every((el) => el.getAttribute('aria-current') === 'true')).toBe(true);
    expect(screen.queryByTestId('agent-runs-focus-missing')).toBeNull();
  });

  it('says so when the run is not among the runs loaded', () => {
    render(<AgentRunsPanel state={ready([run('a')])} variant="full" focusRunId="zzz" />);
    expect(screen.getByTestId('agent-runs-focus-missing').textContent).toContain('zzz');
    expect(document.querySelector('[data-agent-run-focused]')).toBeNull();
  });

  it('CONTROL: with no run asked, and in the recent strip, nothing is marked', () => {
    render(<AgentRunsPanel state={ready([run('a'), run('b')])} variant="full" />);
    expect(document.querySelector('[data-agent-run-focused]')).toBeNull();
    cleanup();
    render(<AgentRunsPanel state={ready([run('a'), run('b')])} variant="recent" focusRunId="b" />);
    expect(document.querySelector('[data-agent-run-focused]')).toBeNull();
    expect(screen.queryByTestId('agent-runs-focus-missing')).toBeNull();
  });
});

describe('the console offers the run link to a metadata author only', () => {
  const RUN = { agentName: 'ticket_summarizer', runId: 'run_try_7', actorLead: 'x', runText: 'run run_try_7' };
  function Probe() {
    const link = React.useContext(AgentRunLinkContext);
    return <div data-testid="probe">{link ? link(RUN, RUN.runText) : 'no link'}</div>;
  }

  it('an author gets a link to the run', () => {
    render(
      <MemoryRouter>
        <AgentRunLinkHost><Probe /></AgentRunLinkHost>
      </MemoryRouter>,
    );
    const anchor = screen.getByRole('link', { name: 'run run_try_7' });
    expect(anchor.getAttribute('href')).toBe('/studio/~all/metadata/agent/ticket_summarizer?tab=runs&agentRun=run_try_7');
  });

  it('a reader who may not author metadata gets none, and neither does a mount with no router', () => {
    canAuthor.value = false;
    render(
      <MemoryRouter>
        <AgentRunLinkHost><Probe /></AgentRunLinkHost>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('probe').textContent).toBe('no link');
    cleanup();
    canAuthor.value = true;
    render(<AgentRunLinkHost><Probe /></AgentRunLinkHost>);
    expect(screen.getByTestId('probe').textContent).toBe('no link');
  });

  it('no link while the session\'s permissions are still loading, when the authoring check would fail open', () => {
    permissionsLoaded.value = false;
    render(
      <MemoryRouter>
        <AgentRunLinkHost><Probe /></AgentRunLinkHost>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('probe').textContent).toBe('no link');
  });
});
