/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#41633 step 3 — the AI usage panel draws the server's split of this
 * environment's month (cloud#6014) as sent: by source, the web searches, and by
 * member (an administrator's view, or the caller's own line). Credits only.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { AiUsageCredits, AiUsageCreditSplit } from '../../hooks/useAiUsage';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? '')),
    language: 'en',
  }),
}));

import { AiUsageBreakdownDialog } from '../AiUsageBreakdownDialog';
import { hasCreditSplit } from '../aiUsageReading';

const BALANCE = { balance: 12340, includedRemaining: 11840, purchasedRemaining: 500, nextGrantAt: '2027-01-01T00:00:00.000Z' };

function credits(split: AiUsageCreditSplit, usedThisMonth = split.total): AiUsageCredits & { split: AiUsageCreditSplit } {
  return { ...BALANCE, usedThisMonth, split };
}

const ADMIN_SPLIT: AiUsageCreditSplit = {
  total: 3000,
  bySource: { chat: 1800, agent_run: 900, agent_test: 180, web_search: 120 },
  webSearches: { count: 12, credits: 120 },
  members: {
    scope: 'organization',
    lines: [
      { userId: 'u1', name: 'Ada', credits: 2000 },
      { userId: 'u2', name: 'Grace', credits: 600 },
    ],
    other: 400,
  },
};

function amount(testId: string): number {
  return Number(screen.getByTestId(`${testId}-credits`).textContent!.replace(/,/g, ''));
}

describe('AiUsageBreakdownDialog', () => {
  it('lists the sources in the billing order, and they add up to the total', () => {
    render(<AiUsageBreakdownDialog open onOpenChange={() => {}} credits={credits(ADMIN_SPLIT)} />);
    expect(screen.getByTestId('ai-usage-breakdown-total')).toHaveTextContent('3,000');
    const rows = within(screen.getByTestId('ai-usage-breakdown-sources')).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'ai-usage-source-chat',
      'ai-usage-source-agent_run',
      'ai-usage-source-agent_test',
      'ai-usage-source-web_search',
    ]);
    const sum = ['chat', 'agent_run', 'agent_test', 'web_search'].reduce((n, s) => n + amount(`ai-usage-source-${s}`), 0);
    expect(sum).toBe(3000);
    expect(screen.getByTestId('ai-usage-source-web_search')).toHaveTextContent('Searches: 12');
  });

  it("an administrator's view names the members and folds the rest into one line", () => {
    render(<AiUsageBreakdownDialog open onOpenChange={() => {}} credits={credits(ADMIN_SPLIT)} />);
    const members = screen.getByTestId('ai-usage-breakdown-members');
    expect(within(members).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('By member')).toBeInTheDocument();
    expect(screen.getByTestId('ai-usage-member-0')).toHaveTextContent('Ada');
    expect(screen.getByTestId('ai-usage-member-1')).toHaveTextContent('Grace');
    expect(screen.getByTestId('ai-usage-member-other')).toHaveTextContent('Everyone else');
    expect(amount('ai-usage-member-0') + amount('ai-usage-member-1') + amount('ai-usage-member-other')).toBe(3000);
  });

  it("anyone else sees their own line only, under 'Your use'", () => {
    const split: AiUsageCreditSplit = {
      total: 3000,
      bySource: { chat: 3000 },
      members: { scope: 'self', lines: [{ userId: 'u2', credits: 600 }] },
    };
    render(<AiUsageBreakdownDialog open onOpenChange={() => {}} credits={credits(split)} />);
    expect(screen.getByText('Your use')).toBeInTheDocument();
    expect(screen.getByTestId('ai-usage-member-0')).toHaveTextContent('You');
    expect(screen.queryByTestId('ai-usage-member-other')).toBeNull();
    expect(screen.queryByText('By member')).toBeNull();
  });

  it("says the organization's month is larger when other environments used credits too", () => {
    render(<AiUsageBreakdownDialog open onOpenChange={() => {}} credits={credits(ADMIN_SPLIT, 5200)} />);
    expect(screen.getByTestId('ai-usage-breakdown-org-total')).toHaveTextContent('Your organization used 5,200 in all');
  });

  it('CONTROL: no organization sentence when this environment is the whole month', () => {
    render(<AiUsageBreakdownDialog open onOpenChange={() => {}} credits={credits(ADMIN_SPLIT)} />);
    expect(screen.queryByTestId('ai-usage-breakdown-org-total')).toBeNull();
  });

  it('never shows a token count or a model id', () => {
    render(<AiUsageBreakdownDialog open onOpenChange={() => {}} credits={credits(ADMIN_SPLIT)} />);
    expect(screen.getByTestId('ai-usage-breakdown')).not.toHaveTextContent(/token/i);
  });
});

describe('hasCreditSplit', () => {
  it('needs a split with something to show', () => {
    expect(hasCreditSplit(undefined)).toBe(false);
    expect(hasCreditSplit({ ...BALANCE, usedThisMonth: 0 })).toBe(false);
    expect(hasCreditSplit(credits({ total: 0, bySource: {} }))).toBe(false);
    expect(hasCreditSplit(credits(ADMIN_SPLIT))).toBe(true);
  });
});
