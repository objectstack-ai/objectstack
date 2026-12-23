// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * On a desktop the bell opens the full-page inbox (objectstack#36741), whose
 * 活动动态 (Activity) tab lists each row and heads the right pane with what
 * happened. Both draw a field change as the record page's 动态 tab, Home's card
 * and the bell's phone sheet draw it (objectstack#40137): an empty side as the
 * pack's word for empty, never the audit writer's empty marker `∅`, and a
 * `richtext` / `html` / `markdown` side as plain text, never its tags or
 * markdown syntax, each side cut to a glance.
 *
 * The rows are `sys_activity` rows read by the real `activityRowToActivityItem`;
 * the feeds and the record view are stood in for, as in `InboxPage-36741`.
 *
 * Direction, written before the run: with the list's summary and the header's
 * title put back on `a.description`, every cell but the CONTROL goes RED.
 */

// The code under test loads this on demand; loading it here keeps that out of a case's time limit.
import '@objectstack/formula/eval-permissions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataCtx } from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import type { ActivityItem } from '../../../layout/activityItemType';
import { CREATED, HOSTILE, MARKDOWN, RICHTEXT, item, metadata, served, type Lang } from '../../../layout/__tests__/activityRichTextChange.fixtures-40137';

const feed = vi.hoisted(() => ({ value: [] as ActivityItem[] }));

vi.mock('../../../hooks/useInboxBell', () => ({
  useInboxBell: () => ({
    notifications: [],
    status: 'ready',
    unreadCount: 0,
    pendingApprovalsCount: 0,
    pendingApprovals: [],
    refreshPendingApprovals: () => {},
    markAllRead: async () => {},
    markRead: async () => {},
    markManyRead: async () => {},
  }),
  postInboxReadReceipts: async () => {},
}));

vi.mock('../../../hooks/sharedUserFeeds', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useSharedActivityFeed: () => ({ value: feed.value, status: 'ready', readable: true }),
    readEarlierInboxMessages: async () => [],
    refreshSharedInbox: () => {},
  };
});

vi.mock('../useInboxPageApprovals', () => ({
  useInboxPageApprovals: () => ({ requests: [], total: 0, status: 'ready' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAuth: () => ({ user: { id: 'u1', email: 'u1@example.com' } }) };
});

vi.mock('../../RecordDetailView', () => ({
  RecordDetailView: () => <div data-testid="record-stub" />,
}));

import { InboxPage } from '../InboxPage';

function renderPage(lang: Lang, value: ActivityItem[]) {
  feed.value = value;
  const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  expect(i18n.language).toBe(lang);
  const el = <InboxPage dataSource={null} />;
  return render(
    <MemoryRouter initialEntries={['/apps/crm/inbox/activity']}>
      <I18nProvider instance={i18n} persistLanguage={false}>
        <MetadataCtx.Provider value={metadata(lang) as never}>
          <Routes>
            <Route path="/apps/:appName/inbox/:inboxTab" element={el} />
            <Route path="*" element={null} />
          </Routes>
        </MetadataCtx.Provider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

/** Each list row's summary line (the row's last text line). */
const summaries = () =>
  screen.getAllByTestId('inbox-page-row').map((row) => row.querySelector('.line-clamp-2')?.textContent ?? null);
/** The right pane's heading: the first row is shown on arrival. */
const heading = () => screen.getByTestId('inbox-detail-header').querySelector('h2')?.textContent;

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

beforeEach(() => setViewport(1280));
afterEach(() => {
  cleanup();
  setViewport(1024);
  delete (window as { __pwned40137?: unknown }).__pwned40137;
});

describe("The full-page inbox's Activity tab draws a field change as the record tab does (objectstack#40137)", () => {
  it('zh-CN: the list and the heading read 空 → its words, never ∅ or tags', () => {
    renderPage('zh-CN', [item(served('a1', 'sys_task', 'description', '说明', '∅', RICHTEXT))]);
    expect(summaries()).toEqual(['说明： 空 → 回电要点：报价\n• 确认交期']);
    expect(heading()).toBe('说明： 空 → 回电要点：报价\n• 确认交期');
  });

  it('en: a markdown change drops its syntax, a side cut to its first two lines', () => {
    renderPage('en', [item(served('a2', 'biz_article', 'body', 'Body', '∅', MARKDOWN))]);
    expect(summaries()).toEqual(['Body: Empty → 欢迎\n这是加粗文字。…']);
    expect(heading()).toBe('Body: Empty → 欢迎\n这是加粗文字。…');
  });

  it('an html side: a stored script is dropped and never runs', () => {
    renderPage('en', [item(served('a3', 'sys_task', 'notes_html', 'Notes', '∅', HOSTILE))]);
    expect(summaries()).toEqual(['Notes: Empty → hello']);
    expect(screen.getByTestId('inbox-detail-header').querySelector('script, img')).toBeNull();
    expect((window as { __pwned40137?: unknown }).__pwned40137).toBeUndefined();
  });

  it('CONTROL: a text field keeps its served text; a row with no change code keeps the server sentence', () => {
    renderPage('en', [item(served('a4', 'sys_task', 'title', 'Title', 'Old', '<b>New</b>')), item(CREATED)]);
    expect(summaries()).toEqual(['Title: Old → <b>New</b>', 'Created Task "Call back"']);
  });
});
