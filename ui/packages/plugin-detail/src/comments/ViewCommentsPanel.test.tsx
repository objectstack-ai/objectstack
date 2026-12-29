/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39085 — the list page's comments column, the panel the host
 * fills:
 *
 * - 「评论」, the filter menu and ✕ at the top; ✕ and Esc close it.
 * - One card per thread: the object's icon and the record's name (which opens
 *   the record and expands nothing), the first comment's author and text with
 *   its mentions highlighted, and 「N 条回复」 with the repliers' faces.
 * - The comment, or 「N 条回复」, expands the thread in place, drawn by the
 *   host; no box for a new thread anywhere.
 * - 「加载更多」 pages the list, and asks again after a failed page.
 * - Loading, empty, filtered-empty with 「显示全部」, refused, failed with a
 *   retry, cannot-scope and unavailable each say so; the three that read
 *   nothing offer no filter menu.
 *
 * And `splitCommentMentions`, which cuts a comment's text for the highlight.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import type { FeedItem } from '@object-ui/types';
import { ViewCommentsPanel, type ViewCommentsPanelProps, type ViewCommentThreadItem } from './ViewCommentsPanel';
import { splitCommentMentions } from './commentMentions';
import { DEFAULT_COMMENT_THREAD_FILTER } from './commentThreads';

afterEach(() => cleanup());

const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 9, minute)).toISOString();

function thread(id: string, over: Partial<ViewCommentThreadItem> & { body?: string; actor?: string } = {}): ViewCommentThreadItem {
  const comment: FeedItem = { id, type: 'comment', actor: over.actor ?? 'Ada Lovelace', body: over.body ?? `comment ${id}`, createdAt: at(1) };
  return {
    id,
    recordId: `rec-${id}`,
    recordName: `Record ${id}`,
    comment,
    replyCount: 0,
    repliers: [],
    ...over,
  };
}

function renderPanel(props: Partial<ViewCommentsPanelProps> = {}) {
  const handlers = {
    onFilterChange: vi.fn(),
    onClose: vi.fn(),
    onOpenRecord: vi.fn(),
    onExpand: vi.fn(),
    onRetry: vi.fn(),
    onLoadMore: vi.fn(),
    renderExpanded: vi.fn((t: ViewCommentThreadItem) => <div data-testid={`live-${t.id}`}>live thread</div>),
  };
  const utils = render(
    <ViewCommentsPanel
      threads={[]}
      state="ready"
      filter={DEFAULT_COMMENT_THREAD_FILTER}
      expandedIds={new Set()}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, ...utils };
}

const panel = () => document.querySelector('[data-view-comments-panel]') as HTMLElement;

describe('objectstack#39085 — ViewCommentsPanel', () => {
  it('draws one card per thread: the record, the first comment with its mention, the replies and their faces', () => {
    renderPanel({
      threads: [
        thread('c1', {
          body: '@Grace Hopper please check',
          replyCount: 3,
          repliers: [{ id: 'u2', name: 'Grace Hopper' }, { id: 'u3', name: 'Linus' }],
        }),
        thread('c2'),
      ],
      objectIcon: <svg data-testid="object-icon" />,
      mentionLabels: ['Grace Hopper'],
    });

    const cards = document.querySelectorAll('[data-view-comment-card]');
    expect(cards).toHaveLength(2);
    const first = cards[0] as HTMLElement;
    expect(within(first).getByTestId('object-icon')).toBeInTheDocument();
    expect(within(first).getByText('Record c1')).toBeInTheDocument();
    expect(within(first).getByText('Ada Lovelace')).toBeInTheDocument();
    const mention = first.querySelector('[data-comment-mention]');
    expect(mention?.textContent).toBe('@Grace Hopper');
    const summary = first.querySelector('[data-comment-replies-summary]') as HTMLElement;
    expect(summary.textContent).toMatch(/3/);
    // No box for a new thread.
    expect(panel().querySelector('textarea')).toBeNull();
    // The second thread has no replies: no summary.
    expect((cards[1] as HTMLElement).querySelector('[data-comment-replies-summary]')).toBeNull();
  });

  it('opens the record from its name without expanding, and expands the thread from the comment or its replies', () => {
    const { onOpenRecord, onExpand } = renderPanel({
      threads: [thread('c1', { replyCount: 1, repliers: [{ id: 'u2', name: 'Grace' }] })],
    });

    fireEvent.click(document.querySelector('[data-view-comment-open-record]') as HTMLElement);
    expect(onOpenRecord).toHaveBeenCalledWith('rec-c1');
    expect(onExpand).not.toHaveBeenCalled();

    fireEvent.click(document.querySelector('[data-view-comment-expand]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-comment-replies-summary]') as HTMLElement);
    expect(onExpand).toHaveBeenCalledTimes(2);
    expect(onExpand).toHaveBeenCalledWith('c1');
  });

  it('draws an expanded thread through the host, under the record row', () => {
    const { renderExpanded } = renderPanel({ threads: [thread('c1'), thread('c2')], expandedIds: new Set(['c2']) });

    expect(screen.getByTestId('live-c2')).toBeInTheDocument();
    expect(screen.queryByTestId('live-c1')).toBeNull();
    expect(renderExpanded).toHaveBeenCalledWith(expect.objectContaining({ id: 'c2' }));
    const expanded = document.querySelector('[data-view-comment-expanded="true"]') as HTMLElement;
    expect(within(expanded).getByText('Record c2')).toBeInTheDocument();
  });

  it('closes on ✕ and on Esc inside it', () => {
    const { onClose } = renderPanel({ threads: [thread('c1')] });

    fireEvent.click(document.querySelector('[data-comments-panel-close]') as HTMLElement);
    fireEvent.keyDown(document.querySelector('[data-view-comment-expand]') as HTMLElement, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('pages the list with load more, and asks again after a failed page', () => {
    const { onLoadMore, rerender } = renderPanel({ threads: [thread('c1')], hasMore: true });

    const more = document.querySelector('[data-view-comments-load-more]') as HTMLElement;
    expect(more).toHaveTextContent('Load more');
    fireEvent.click(more);
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    rerender(
      <ViewCommentsPanel
        threads={[thread('c1')]}
        state="ready"
        filter={DEFAULT_COMMENT_THREAD_FILTER}
        onFilterChange={vi.fn()}
        expandedIds={new Set()}
        onExpand={vi.fn()}
        renderExpanded={() => null}
        onLoadMore={onLoadMore}
        loadMoreFailed
      />,
    );
    expect(document.querySelector('[data-view-comments-load-more]')).toHaveTextContent('Retry');
  });

  it('says the filter hides everything and offers all threads', () => {
    const { onFilterChange } = renderPanel({ threads: [], filter: { showResolved: false, onlyMine: true } });

    expect(document.querySelector('[data-comments-empty="filtered"]')).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-comments-show-all]') as HTMLElement);
    expect(onFilterChange).toHaveBeenCalledWith({ showResolved: true, onlyMine: false });
  });

  it('says the view has no comments when nothing is filtered out', () => {
    renderPanel({ threads: [], filter: { showResolved: true, onlyMine: false } });

    expect(document.querySelector('[data-comments-empty=""]')).toHaveTextContent('No comments on the records in this view');
  });

  it('draws loading, and a failed read with a retry', () => {
    const { onRetry, rerender } = renderPanel({ state: 'loading' });
    expect(panel().getAttribute('data-view-comments-state')).toBe('loading');
    expect(screen.getByRole('status')).toBeInTheDocument();

    rerender(
      <ViewCommentsPanel
        threads={[]}
        state="failed"
        filter={DEFAULT_COMMENT_THREAD_FILTER}
        onFilterChange={vi.fn()}
        expandedIds={new Set()}
        onExpand={vi.fn()}
        renderExpanded={() => null}
        onRetry={onRetry}
      />,
    );
    expect(document.querySelector('[data-comments-note="failed"]')).toHaveTextContent("We couldn't load the comments for this view.");
    fireEvent.click(document.querySelector('[data-view-comments-retry]') as HTMLElement);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['denied', "You don't have permission to view comments on this object."],
    ['unscoped', "Comments can't be listed for this view's filter."],
    ['unavailable', "This server can't list the comments of a view."],
  ] as const)('says %s and offers no filter menu', (state, text) => {
    renderPanel({ state, threads: [thread('c1')] });

    expect(document.querySelector(`[data-comments-note="${state}"]`)).toHaveTextContent(text);
    expect(document.querySelector('[data-view-comment-card]')).toBeNull();
    expect(panel().querySelector('[data-comments-filter]')).toBeNull();
  });
});

describe('objectstack#39085 — splitCommentMentions', () => {
  it('marks a known name whole, longest first, and a bare @word otherwise', () => {
    expect(splitCommentMentions('hi @Anna Lee and @bob.', ['Anna', 'Anna Lee'])).toEqual([
      { text: 'hi ', mention: false },
      { text: '@Anna Lee', mention: true },
      { text: ' and ', mention: false },
      { text: '@bob', mention: true },
      { text: '.', mention: false },
    ]);
  });

  it('leaves an address and a name run into a word as text', () => {
    expect(splitCommentMentions('mail a@b.com', ['b'])).toEqual([{ text: 'mail a@b.com', mention: false }]);
    expect(splitCommentMentions('@Annabel', ['Anna'])).toEqual([{ text: '@Annabel', mention: true }]);
  });

  it('answers nothing for no text and the text alone with no @', () => {
    expect(splitCommentMentions('')).toEqual([]);
    expect(splitCommentMentions('plain')).toEqual([{ text: 'plain', mention: false }]);
  });
});
