/**
 * objectstack#38454 — the conversation list's optional row filter, which the
 * app's `ai:chat` page will pass to list only the conversations it started for
 * its app (`metadata.activePackageId`, ui ADR-0057 Amendment A4).
 *
 * - With a filter, only the rows it accepts are listed: the open conversation
 *   is not exempt, and only those rows read their missing previews.
 * - With no row accepted, the list says it has no chats.
 * - Without a filter, the agent scoping is what it was: every row of the
 *   agent (the open one and agent-less ones kept), every row's preview read.
 *
 * Harness: its own list stand-in, because the one in
 * `ConversationsSidebar.test.tsx` answers a fixed two rows with no `metadata`,
 * which its pins count.
 */
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ConversationListItem, UseConversationListOptions } from '../../../hooks/useConversationList';

const now = Date.now();
const ROWS: ConversationListItem[] = [
  { id: 'page-crm', title: 'Open deals', agentId: 'ask', metadata: { activePackageId: 'crm' }, updatedAt: new Date(now).toISOString() },
  { id: 'page-hr', title: 'Leave balance', agentId: 'ask', metadata: { activePackageId: 'hr' }, updatedAt: new Date(now - 1000).toISOString() },
  { id: 'drawer-ask', title: 'Drawer question', agentId: 'ask', updatedAt: new Date(now - 2000).toISOString() },
  { id: 'drawer-build', title: 'Build an app', agentId: 'build', updatedAt: new Date(now - 3000).toISOString() },
  { id: 'fresh', title: 'Not sent yet', updatedAt: new Date(now - 4000).toISOString() },
];

const seen: { options?: UseConversationListOptions } = {};
vi.mock('../../../hooks/useConversationList', () => ({
  useConversationList: (options: UseConversationListOptions) => {
    seen.options = options;
    return {
      conversations: ROWS,
      isLoading: false,
      error: undefined,
      refetch: vi.fn(),
      remove: vi.fn(async () => undefined),
      rename: vi.fn(async () => undefined),
    };
  },
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      (({ 'console.ai.noChatsYet': 'No chats yet' }) as Record<string, string>)[key] ?? String(options?.defaultValue ?? key),
  }),
}));

import { ConversationsSidebar } from '../ConversationsSidebar';
import { conversationBelongsToAskPage } from '../appAskPageModel';

/** The page's rule over a row: started by this app's page for package `crm`. */
const crmPageRows = (row: ConversationListItem) => conversationBelongsToAskPage(row, 'crm');

function renderList(props: { rowFilter?: (row: ConversationListItem) => boolean; activeConversationId?: string }) {
  render(
    <MemoryRouter>
      <ConversationsSidebar
        userId="u1"
        apiBase="/api/v1/ai"
        activeAgent="ask"
        onSelectConversation={vi.fn()}
        onNewConversation={vi.fn()}
        {...props}
      />
    </MemoryRouter>,
  );
}

function listedIds(): string[] {
  return screen
    .queryAllByTestId(/^ai-conversation-row-/)
    .map((row) => row.getAttribute('data-testid')!.replace('ai-conversation-row-', ''));
}

beforeEach(() => {
  seen.options = undefined;
});

describe('ConversationsSidebar row filter (objectstack#38454)', () => {
  it('lists only the rows the filter accepts, the open conversation included', () => {
    renderList({ rowFilter: crmPageRows, activeConversationId: 'drawer-ask' });
    expect(listedIds()).toEqual(['page-crm']);
  });

  it('reads missing previews only for the rows the filter accepts', () => {
    renderList({ rowFilter: crmPageRows });
    const select = seen.options?.selectBackfillRows;
    expect(select).toBeTypeOf('function');
    expect(select!(ROWS).map((r) => r.id)).toEqual(['page-crm']);
  });

  it('says there are no chats when the filter accepts no row', () => {
    renderList({ rowFilter: () => false });
    expect(listedIds()).toEqual([]);
    expect(screen.getByText('No chats yet')).toBeInTheDocument();
  });
});

describe('ConversationsSidebar without a row filter (objectstack#38454)', () => {
  it('scopes by agent alone, as before: the agent’s rows, agent-less rows and the open one', () => {
    renderList({ activeConversationId: 'drawer-build' });
    expect(listedIds()).toEqual(['page-crm', 'page-hr', 'drawer-ask', 'drawer-build', 'fresh']);
  });

  it('a row of another agent that is not open is left out, and every row may read its preview', () => {
    renderList({});
    expect(listedIds()).toEqual(['page-crm', 'page-hr', 'drawer-ask', 'fresh']);
    expect(seen.options?.selectBackfillRows).toBeUndefined();
  });
});
