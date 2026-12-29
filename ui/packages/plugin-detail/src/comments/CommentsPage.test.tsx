/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The phone's comment page (objectstack#36076), drawn from the host's
 * `DiscussionContext` alone:
 *
 * - The list shows the top-level comments, oldest first, each with its
 *   「N 条回复」; no reply is on the list. A tap on a comment (or on its reply
 *   count) opens its thread; a tap on a reaction is the reaction's.
 * - A thread shows its comment first and every reply after it.
 * - The comment box is docked at the foot: in the list it writes a comment, in
 *   a thread a reply to the thread's comment. It names no keyboard shortcut,
 *   and its toolbar sits under the text: mention, bold, italic, list, code,
 *   send.
 * - A long press (or the context menu) raises the comment's actions: the six
 *   reactions, Mark resolved on a thread's comment only, Edit and Delete only
 *   where the comment thread hands them (the viewer's own comment). The click
 *   that ends the hold opens nothing. The press tells the host, and the sheet
 *   follows the comment's actions while it is up. The menu key and a right
 *   click raise them every time, and take no click away.
 * - The filter (resolved shown, only mine) is the desktop panel's.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DiscussionContextProvider, type DiscussionContextValue } from '@object-ui/react';
import type { FeedItem } from '@object-ui/types';
import { CommentsPage, type CommentsPageProps } from './CommentsPage';
import { COMMENT_LONG_PRESS_MS, useCommentPress } from './useCommentPress';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (minute: number) => new Date(Date.UTC(2026, 10, 21, 9, minute)).toISOString();

// c1: the viewer's, two replies, a 👍 of the viewer's. c2: Grace's.
const ITEMS: FeedItem[] = [
  { id: 'c2', type: 'comment', actor: 'Grace', body: 'second thread', createdAt: at(10), resolved: false },
  {
    id: 'c1',
    type: 'comment',
    actor: 'Ada',
    body: 'first thread',
    createdAt: at(1),
    authoredByViewer: true,
    resolved: false,
    reactions: [{ emoji: '👍', count: 1, reacted: true }],
  },
  { id: 'r1', type: 'comment', actor: 'Grace', body: 'first reply', createdAt: at(5), parentId: 'c1' },
  { id: 'r2', type: 'comment', actor: 'Ada', body: 'second reply', createdAt: at(6), parentId: 'c1', authoredByViewer: true },
  { id: 'a1', type: 'field_change', actor: 'System', body: 'stage changed', createdAt: at(2) },
];

function renderPage(
  props: Partial<CommentsPageProps> = {},
  value: Partial<DiscussionContextValue> = {},
) {
  const writes = {
    onAddComment: vi.fn(),
    onAddReply: vi.fn(),
    onToggleReaction: vi.fn(),
    onEditComment: vi.fn(),
    onDeleteComment: vi.fn(),
    onResolveComment: vi.fn(),
  };
  const handlers = { onOpenThread: vi.fn(), onBack: vi.fn(), onEngage: vi.fn() };
  const view = (threadId: string | null) => (
    <DiscussionContextProvider items={ITEMS as any[]} {...writes} {...value}>
      <CommentsPage threadId={threadId} backLabel="Acme Corp" {...handlers} {...props} />
    </DiscussionContextProvider>
  );
  const utils = render(view(props.threadId ?? null));
  return { ...writes, ...handlers, rerenderAt: (threadId: string | null) => utils.rerender(view(threadId)) };
}

const page = () => screen.getByRole('dialog');
const commentEl = (id: string) => document.querySelector(`[data-comment-id="${id}"]`) as HTMLElement;
const sheet = () => document.querySelector('[data-comment-action-sheet]') as HTMLElement | null;

function hold(el: HTMLElement) {
  fireEvent.pointerDown(el, { pointerType: 'touch', button: 0, clientX: 10, clientY: 10 });
  act(() => {
    vi.advanceTimersByTime(COMMENT_LONG_PRESS_MS);
  });
  fireEvent.pointerUp(el, { pointerType: 'touch' });
  fireEvent.click(el);
}

describe('CommentsPage — the list', () => {
  it('shows the top-level comments with their reply count, and no reply', () => {
    renderPage();
    expect(page()).toHaveAttribute('data-comments-page', 'list');
    const roots = Array.from(document.querySelectorAll('[data-comments-list] [data-comment-thread] > [data-comment-item]')).map(
      (el) => el.getAttribute('data-comment-id'),
    );
    expect(roots).toEqual(['c1', 'c2']);
    expect(screen.getByRole('button', { name: /2 replies/ })).toBeInTheDocument();
    expect(screen.queryByText('first reply')).toBeNull();
    expect(screen.queryByText('stage changed')).toBeNull();
    expect(within(page()).getByRole('heading', { name: 'Comments' })).toBeInTheDocument();
  });

  it('a tap on a comment or its reply count opens the thread; a tap on a reaction is the reaction', () => {
    const { onOpenThread, onToggleReaction } = renderPage();
    fireEvent.click(screen.getByText('second thread'));
    expect(onOpenThread).toHaveBeenLastCalledWith('c2');
    fireEvent.click(screen.getByRole('button', { name: /2 replies/ }));
    expect(onOpenThread).toHaveBeenLastCalledWith('c1');
    onOpenThread.mockClear();
    fireEvent.click(commentEl('c1').querySelector('[data-comment-reaction="👍"]')!);
    expect(onToggleReaction).toHaveBeenCalledWith('c1', '👍');
    expect(onOpenThread).not.toHaveBeenCalled();
  });

  it('a focused comment opens on Enter', () => {
    const { onOpenThread } = renderPage();
    fireEvent.keyDown(commentEl('c2'), { key: 'Enter' });
    expect(onOpenThread).toHaveBeenCalledWith('c2');
  });

  it('「‹」 names the record and goes back', () => {
    const { onBack } = renderPage();
    const back = within(page()).getByRole('button', { name: /Acme Corp/ });
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('the docked box writes a new comment and names no keyboard shortcut', async () => {
    const { onAddComment, onAddReply } = renderPage();
    const dock = document.querySelector('[data-comments-composer="comment"]') as HTMLElement;
    const box = within(dock).getByRole('textbox');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'hello' } });
    const toolbar = dock.querySelector('[data-composer-toolbar="phone"]') as HTMLElement;
    expect(within(toolbar).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Mention someone',
      'Bold',
      'Italic',
      'List',
      'Inline code',
      'Send',
    ]);
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: 'Send' }));
    });
    expect(onAddComment).toHaveBeenCalledWith('hello');
    expect(onAddReply).not.toHaveBeenCalled();
    expect(page().innerHTML).not.toMatch(/Ctrl/);
  });
});

describe('CommentsPage — a thread', () => {
  it('shows the comment first and its replies after it, and replies to the thread', async () => {
    const { onAddReply, onAddComment } = renderPage({ threadId: 'c1' });
    expect(page()).toHaveAttribute('data-comments-page', 'thread');
    const thread = document.querySelector('[data-comments-thread]') as HTMLElement;
    const order = Array.from(thread.querySelectorAll('[data-comment-item]')).map((el) => el.getAttribute('data-comment-id'));
    expect(order).toEqual(['c1', 'r1', 'r2']);
    expect(within(page()).getByRole('button', { name: /Comments/ })).toHaveAttribute('data-comments-page-back');
    const dock = document.querySelector('[data-comments-composer="reply"]') as HTMLElement;
    const box = within(dock).getByRole('textbox');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'me too' } });
    await act(async () => {
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));
    });
    expect(onAddReply).toHaveBeenCalledWith('c1', 'me too');
    expect(onAddComment).not.toHaveBeenCalled();
  });

  it('a thread that is not here shows the list', () => {
    renderPage({ threadId: 'gone' });
    expect(page()).toHaveAttribute('data-comments-page', 'list');
  });

  it('keeps the list draft while a thread is open', () => {
    const { rerenderAt } = renderPage();
    const listBox = () =>
      within(document.querySelector('[data-comments-composer="comment"]') as HTMLElement).getByRole('textbox');
    fireEvent.focus(listBox());
    fireEvent.change(listBox(), { target: { value: 'half written' } });
    rerenderAt('c2');
    rerenderAt(null);
    expect(listBox()).toHaveValue('half written');
  });
});

describe('CommentsPage — the long press', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("raises the reactions, Mark resolved, Edit and Delete on the viewer's own comment, and the release opens nothing", () => {
    const { onOpenThread, onEngage } = renderPage();
    hold(commentEl('c1'));
    expect(sheet()).not.toBeNull();
    expect(onOpenThread).not.toHaveBeenCalled();
    expect(onEngage).toHaveBeenCalledTimes(1);
    const emojis = Array.from(sheet()!.querySelectorAll('[data-comment-emoji]')).map((el) => el.getAttribute('data-comment-emoji'));
    expect(emojis).toHaveLength(6);
    expect(sheet()!.querySelector('[data-comment-emoji="👍"]')).toHaveAttribute('aria-pressed', 'true');
    const rows = Array.from(sheet()!.querySelectorAll('[data-comment-action]')).map((el) => el.getAttribute('data-comment-action'));
    expect(rows).toEqual(['resolve', 'edit', 'delete']);
  });

  it("offers no Edit or Delete on another person's comment", () => {
    renderPage();
    hold(commentEl('c2'));
    const rows = Array.from(sheet()!.querySelectorAll('[data-comment-action]')).map((el) => el.getAttribute('data-comment-action'));
    expect(rows).not.toContain('edit');
    expect(rows).not.toContain('delete');
    expect(sheet()!.querySelectorAll('[data-comment-emoji]')).toHaveLength(6);
  });

  it('offers Mark resolved on the thread’s comment only, never on a reply', () => {
    renderPage({ threadId: 'c1' });
    hold(commentEl('r2'));
    const rows = Array.from(sheet()!.querySelectorAll('[data-comment-action]')).map((el) => el.getAttribute('data-comment-action'));
    expect(rows).toEqual(['edit', 'delete']);
  });

  it('a reaction in the sheet toggles it and closes the sheet; Delete goes to the host', () => {
    const { onToggleReaction, onDeleteComment } = renderPage();
    hold(commentEl('c1'));
    fireEvent.click(sheet()!.querySelector('[data-comment-emoji="🎉"]')!);
    expect(onToggleReaction).toHaveBeenCalledWith('c1', '🎉');
    hold(commentEl('c1'));
    fireEvent.click(sheet()!.querySelector('[data-comment-action="delete"]')!);
    expect(onDeleteComment).toHaveBeenCalledWith('c1');
  });

  it('a press that travels is a scroll, not a hold', () => {
    renderPage();
    const el = commentEl('c2');
    fireEvent.pointerDown(el, { pointerType: 'touch', button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(el, { pointerType: 'touch', clientX: 10, clientY: 40 });
    act(() => {
      vi.advanceTimersByTime(COMMENT_LONG_PRESS_MS);
    });
    expect(sheet()).toBeNull();
  });

  it('the context menu raises the same sheet', () => {
    renderPage();
    fireEvent.contextMenu(commentEl('c2'));
    expect(sheet()).not.toBeNull();
  });

  // objectstack#44431: what the keyboard's menu key fires on a focused comment.
  const menuKey = (el: HTMLElement) => {
    fireEvent.keyDown(el, { key: 'ContextMenu' });
    fireEvent.contextMenu(el);
  };
  const pickCloses = (emoji: string) => {
    fireEvent.click(sheet()!.querySelector(`[data-comment-emoji="${emoji}"]`)!);
    expect(sheetOpen()).toBe(false);
  };
  const sheetOpen = () => sheet()?.getAttribute('data-state') === 'open';

  it('the menu key raises the sheet every time, on the same comment and on another one, after a hold too', () => {
    renderPage();
    for (const id of ['c2', 'c2', 'c1']) {
      menuKey(commentEl(id));
      expect(sheetOpen()).toBe(true);
      pickCloses('🎉');
    }
    // A hold whose click never comes, as on Android.
    fireEvent.pointerDown(commentEl('c2'), { pointerType: 'touch', button: 0, clientX: 10, clientY: 10 });
    act(() => {
      vi.advanceTimersByTime(COMMENT_LONG_PRESS_MS);
    });
    fireEvent.pointerUp(commentEl('c2'), { pointerType: 'touch' });
    expect(sheetOpen()).toBe(true);
    pickCloses('🎉');
    menuKey(commentEl('c2'));
    expect(sheetOpen()).toBe(true);
  });

  it('a right click raises the sheet every time', () => {
    renderPage();
    for (let i = 0; i < 2; i += 1) {
      fireEvent.pointerDown(commentEl('c2'), { pointerType: 'mouse', button: 2 });
      fireEvent.contextMenu(commentEl('c2'));
      expect(sheetOpen()).toBe(true);
      pickCloses('🎉');
    }
  });

  it('after the menu key the first click on a comment is a click', () => {
    const { onOpenThread } = renderPage();
    menuKey(commentEl('c2'));
    pickCloses('🎉');
    // A click no pointer brings, as a screen reader's.
    fireEvent.click(commentEl('c2'));
    expect(onOpenThread).toHaveBeenCalledWith('c2');
  });

  it.each([
    ['before', COMMENT_LONG_PRESS_MS - 50],
    ['after', COMMENT_LONG_PRESS_MS + 50],
  ])("a held finger opens the actions once when Android's own menu comes %s the hold completes", (_when, menuAt) => {
    const onLongPress = vi.fn();
    const onTap = vi.fn();
    const Host = () => {
      const { bind } = useCommentPress({ onLongPress, onTap });
      return <div data-testid="held" {...bind({ item: ITEMS[0], isRoot: true })} />;
    };
    render(<Host />);
    const el = screen.getByTestId('held');
    fireEvent.pointerDown(el, { pointerType: 'touch', button: 0, clientX: 10, clientY: 10 });
    act(() => {
      vi.advanceTimersByTime(menuAt);
    });
    fireEvent.contextMenu(el);
    act(() => {
      vi.advanceTimersByTime(COMMENT_LONG_PRESS_MS);
    });
    fireEvent.pointerUp(el, { pointerType: 'touch' });
    fireEvent.click(el);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onTap).not.toHaveBeenCalled();
    // The hold is over: the next tap is a tap.
    fireEvent.click(el);
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('the press engages before the hold opens, and a verdict that lands while the sheet is up adds its rows', () => {
    const writes = {
      onToggleReaction: vi.fn(),
      onEditComment: vi.fn(),
      onDeleteComment: vi.fn(),
      onResolveComment: vi.fn(),
    };
    const onEngage = vi.fn();
    const view = (updatesOthers: boolean | undefined) => (
      <DiscussionContextProvider items={ITEMS as any[]} {...writes} moderatesComments updatesOthersComments={updatesOthers}>
        <CommentsPage threadId={null} backLabel="Acme" onOpenThread={vi.fn()} onBack={vi.fn()} onEngage={onEngage} />
      </DiscussionContextProvider>
    );
    const { rerender } = render(view(undefined));
    const el = commentEl('c2');
    fireEvent.pointerDown(el, { pointerType: 'touch', button: 0, clientX: 10, clientY: 10 });
    // The host is told at the press, not at the end of the hold.
    expect(onEngage).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(COMMENT_LONG_PRESS_MS);
    });
    fireEvent.pointerUp(el, { pointerType: 'touch' });
    fireEvent.click(el);
    const rows = () =>
      Array.from(sheet()!.querySelectorAll('[data-comment-action]')).map((row) => row.getAttribute('data-comment-action'));
    // Grace's comment, before the host has its answer: Mark resolved (any
    // thread the viewer reads, objectstack#36186) and Delete (the viewer moderates).
    expect(rows()).toEqual(['resolve', 'delete']);
    // The answer lands with the sheet still up: Edit of another's comment joins.
    rerender(view(true));
    expect(rows()).toEqual(['resolve', 'edit', 'delete']);
    fireEvent.click(sheet()!.querySelector('[data-comment-action="resolve"]')!);
    expect(writes.onResolveComment).toHaveBeenCalledWith('c2', true);
  });

  it("behind the own-comment delete door (objectstack#36191) Delete is offered on the viewer's own comment with no reply only", () => {
    renderPage({ threadId: 'c1' }, { ownCommentDeletesOnly: true, moderatesComments: true });
    const rowsOf = (id: string) => {
      hold(commentEl(id));
      return Array.from(sheet()!.querySelectorAll('[data-comment-action]')).map((el) => el.getAttribute('data-comment-action'));
    };
    // The viewer's own reply: Delete.
    expect(rowsOf('r2')).toContain('delete');
    // The viewer's own comment with replies under it: the door keeps it.
    expect(rowsOf('c1')).not.toContain('delete');
    // Grace's reply: not the viewer's, so no Delete even though they moderate.
    expect(rowsOf('r1')).not.toContain('delete');
  });

  it('a read-only discussion raises no sheet and docks no box', () => {
    render(
      <DiscussionContextProvider items={ITEMS as any[]}>
        <CommentsPage threadId={null} backLabel="Acme" onOpenThread={vi.fn()} onBack={vi.fn()} />
      </DiscussionContextProvider>,
    );
    expect(document.querySelector('[data-comments-composer]')).toBeNull();
    hold(commentEl('c2'));
    expect(sheet()).toBeNull();
  });
});

describe('CommentsPage — the filter', () => {
  it('hides resolved threads by default and shows them from the filter', () => {
    const items = ITEMS.map((i) => (i.id === 'c2' ? { ...i, resolved: true } : i));
    render(
      <DiscussionContextProvider items={items as any[]}>
        <CommentsPage threadId={null} backLabel="Acme" onOpenThread={vi.fn()} onBack={vi.fn()} />
      </DiscussionContextProvider>,
    );
    expect(screen.queryByText('second thread')).toBeNull();
    expect(document.querySelector('[data-comments-filter]')).not.toBeNull();
  });
});

describe('CommentsPage — the top bar', () => {
  // jsdom lays nothing out, so the pin is the structure that keeps a long
  // record name off the centred title: the back button capped at its column,
  // the label truncating inside it, and the two side columns equal.
  it('holds a long record name inside the left column, truncated, on the list and in a thread', () => {
    const name = 'A record name long enough to reach the centred title';
    renderPage({ backLabel: name });
    const header = page().querySelector('header') as HTMLElement;
    expect(header).toHaveClass('grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]');
    const back = page().querySelector('[data-comments-page-back]') as HTMLElement;
    expect(back).toHaveClass('max-w-full', 'justify-self-start');
    expect(within(back).getByText(name)).toHaveClass('truncate');
    cleanup();

    renderPage({ threadId: 'c1', backLabel: name });
    const threadBack = page().querySelector('[data-comments-page-back]') as HTMLElement;
    expect(threadBack).toHaveClass('max-w-full');
    expect(within(threadBack).getByText('Comments')).toHaveClass('truncate');
  });
});

describe('CommentsPage — a host-supplied thread title (objectstack#39171)', () => {
  const heading = () => page().querySelector('header h2') as HTMLElement;

  it("a thread's header reads the host's title, and pressing it is the host's press", () => {
    const onPress = vi.fn();
    renderPage({ threadId: 'c1', threadTitle: { label: 'Write the spec', onPress } });
    expect(heading()).toHaveTextContent('Write the spec');
    expect(heading()).not.toHaveTextContent('Thread');
    expect(page()).toHaveAttribute('aria-label', 'Write the spec');
    // A long name is held to half the header and truncates inside its button.
    expect(heading()).toHaveClass('max-w-[50vw]', 'truncate');
    const press = within(heading()).getByRole('button', { name: 'Write the spec' });
    expect(within(press).getByText('Write the spec')).toHaveClass('truncate');
    fireEvent.click(press);
    expect(onPress).toHaveBeenCalledTimes(1);
    // The back button is unchanged: it still returns to the list.
    expect(within(page().querySelector('[data-comments-page-back]') as HTMLElement).getByText('Comments')).toBeInTheDocument();
  });

  it('a title with no press is plain text', () => {
    renderPage({ threadId: 'c1', threadTitle: { label: 'Write the spec' } });
    expect(heading()).toHaveTextContent('Write the spec');
    expect(within(heading()).queryByRole('button')).toBeNull();
  });

  it("the list level's header keeps its own title", () => {
    renderPage({ threadId: null, threadTitle: { label: 'Write the spec', onPress: vi.fn() } });
    expect(heading()).toHaveTextContent('Comments');
    expect(heading()).not.toHaveAttribute('data-comments-page-title');
    expect(within(heading()).queryByRole('button')).toBeNull();
  });

  it("CONTROL: with no title (the record page's own host) a thread's header reads the generic title", () => {
    renderPage({ threadId: 'c1' });
    expect(heading()).toHaveTextContent('Thread');
    expect(heading()).not.toHaveClass('max-w-[50vw]');
    expect(heading()).not.toHaveAttribute('data-comments-page-title');
    expect(within(heading()).queryByRole('button')).toBeNull();
    expect(page()).toHaveAttribute('aria-label', 'Thread');
  });
});

describe('CommentsPage — opened at a comment (objectstack#36410)', () => {
  it('a thread opened at a reply scrolls to it and marks it', () => {
    const box = (top: number, height: number) =>
      ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-comments-thread')) return box(100, 400);
      if (this.getAttribute('data-comment-id') === 'r2') return box(700, 40);
      return box(0, 0);
    });
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-comments-thread') ? 400 : 0;
    });
    try {
      renderPage({ threadId: 'c1', focusCommentId: 'r2' });
      expect(page()).toHaveAttribute('data-comments-page', 'thread');
      expect(commentEl('r2')).toHaveAttribute('data-comment-target', 'true');
      // 700 - 100 - (400 - 40) / 2
      expect((document.querySelector('[data-comments-thread]') as HTMLElement).scrollTop).toBe(420);
    } finally {
      rect.mockRestore();
      height.mockRestore();
    }
  });

  it('CONTROL: a thread opened without one opens at its top, nothing marked', () => {
    renderPage({ threadId: 'c1' });
    expect(document.querySelector('[data-comment-target]')).toBeNull();
    expect((document.querySelector('[data-comments-thread]') as HTMLElement).scrollTop).toBe(0);
  });
});

/** No animation runs here: the end of the slide out is what unmounts a closed drawer. */
function slideOut(drawer: HTMLElement) {
  expect(drawer).toHaveAttribute('data-state', 'closed');
  const end = Object.assign(new Event('animationend'), { animationName: getComputedStyle(drawer).animationName });
  act(() => { drawer.dispatchEvent(end); });
}

/**
 * The keyboard in an open drawer (objectstack#44179): it takes the focus
 * itself, no field does; Tab and Shift+Tab stay inside; Escape gives the focus
 * back to the button.
 */
async function holdsTheKeyboard(user: ReturnType<typeof userEvent.setup>, drawer: HTMLElement, button: HTMLElement) {
  await waitFor(() => expect(drawer).toHaveFocus());
  for (const shift of [true, false, false, false, true]) {
    await user.tab({ shift });
    expect(drawer).toContainElement(document.activeElement as HTMLElement);
  }
  await user.keyboard('{Escape}');
  slideOut(drawer);
  await waitFor(() => expect(button).toHaveFocus());
}

describe('CommentsPage — the comment actions hold the keyboard (objectstack#44179)', () => {
  it('they take the focus, Tab stays inside, and Escape gives the focus back to the comment', async () => {
    renderPage();
    const comment = commentEl('c1');
    act(() => comment.focus());
    // What the keyboard's menu key fires.
    fireEvent.contextMenu(comment);
    await waitFor(() => expect(sheet()).not.toBeNull());
    await holdsTheKeyboard(userEvent.setup(), sheet()!, comment);
  });

  // Each has a control after the edit box: the nearest neighbour a closing
  // sheet would hand the focus to.
  const reaction: FeedItem = { ...ITEMS[1], id: 'liked' };
  const replied: FeedItem = { ...ITEMS[1], id: 'replied', reactions: undefined };
  const reply: FeedItem = { ...ITEMS[2], parentId: 'replied' };

  it.each([
    ['a reaction', 'liked', [reaction]],
    ['a reply', 'replied', [replied, reply]],
  ])('Edit on a comment with %s puts the focus in the edit box', async (_what, id, items) => {
    renderPage({}, { items: items as any[] });
    act(() => commentEl(id).focus());
    fireEvent.contextMenu(commentEl(id));
    await waitFor(() => expect(sheet()).toHaveFocus());
    const drawer = sheet()!;
    // No focus on the pressed button, as a finger presses in Safari.
    fireEvent.click(drawer.querySelector('[data-comment-action="edit"]')!);
    // The sheet gives the focus back a moment after it is gone, on this event.
    const gaveBack = new Promise((done) => {
      drawer.addEventListener('focusScope.autoFocusOnUnmount', done, { once: true });
    });
    slideOut(drawer);
    await act(() => gaveBack);
    expect(sheet()).toBeNull();
    expect(within(commentEl(id)).getByRole('textbox')).toHaveFocus();
  });
});
