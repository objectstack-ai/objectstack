/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@object-ui/components';
import { CommentsPanel } from '@object-ui/plugin-detail';

/** The comment panel's width on the desktop (objectstack#36075, item 4). */
export const COMMENTS_PANEL_WIDTH = 380;

/**
 * From this window width the record page gives the panel its 380 px; a
 * narrower window draws the panel over the page instead.
 */
export const COMMENTS_PANEL_BESIDE_MIN_WINDOW = 1280;

/**
 * Where the open panel is drawn on the record's full page: `beside` the
 * record, which gives it the width; or `over` the page's right edge (a window
 * under 1280). A record drawn in a drawer or pane has no panel
 * (objectstack#36225): its comments are the full page's.
 */
export type CommentsPanelPlacement = 'beside' | 'over';

export function commentsPanelPlacement(windowWidth: number): CommentsPanelPlacement {
  return windowWidth >= COMMENTS_PANEL_BESIDE_MIN_WINDOW ? 'beside' : 'over';
}

/**
 * The browser's record of whether the reader keeps the comment panel open
 * (objectstack#36075, item 2).
 */
export const COMMENTS_PANEL_OPEN_KEY = 'os:record-comments-panel:page';

/**
 * Whether the reader keeps the record page's comment panel open
 * (objectstack#36075, item 2): a preference, kept in this browser, so a
 * record opened later opens with the panel as it was left. `key` names the
 * preference: the list page's comments column keeps its own
 * (objectstack#39085).
 */
export function useCommentsPanelOpen(key: string = COMMENTS_PANEL_OPEN_KEY): [boolean, (open: boolean) => void] {
  const [open, setOpenState] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(key) === 'open';
    } catch {
      return false;
    }
  });
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      try {
        if (next) window.localStorage.setItem(key, 'open');
        else window.localStorage.removeItem(key);
      } catch {
        // Storage refused (a private window): the panel still opens and closes.
      }
    },
    [key],
  );
  return [open, setOpen];
}

/** The window's width now and on every resize. */
export function useWindowWidth(): number {
  const read = () => (typeof window === 'undefined' ? 0 : window.innerWidth);
  const [width, setWidth] = useState<number>(read);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setWidth(read());
    window.addEventListener('resize', onResize);
    onResize();
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

const PLACEMENT_CLASS: Record<CommentsPanelPlacement, string> = {
  beside: 'relative w-[380px] shrink-0 border-s border-border',
  over: 'absolute inset-y-0 end-0 z-30 w-[380px] max-w-full border-s border-border shadow-xl',
};

/**
 * The record's comment panel, in its place beside or over the record.
 * `onEngage` is called when the pointer first enters the panel or focus first
 * moves into it: the reader is reaching for a comment, so the host may ask
 * what that takes without opening the record or the panel asking anything
 * (objectstack#28470).
 */
export function RecordCommentsAside({
  placement,
  onClose,
  onEngage,
  focusThreadId,
  focusCommentId,
}: {
  placement: CommentsPanelPlacement;
  onClose: () => void;
  onEngage?: () => void;
  /** objectstack#36410 — the thread (and comment) a link opened the panel at. */
  focusThreadId?: string | null;
  focusCommentId?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Closed from inside (✕, Esc), the focus goes back to the record: to the
  // comments icon that opened the panel, the nearest one round it (the page's
  // header).
  const close = useCallback(() => {
    const el = ref.current;
    const hadFocus = !!el && el.contains(document.activeElement);
    let button: HTMLElement | null = null;
    for (let node = el?.parentElement; node && !button; node = node.parentElement) {
      button = node.querySelector<HTMLElement>('[data-comments-button]');
    }
    onClose();
    if (hadFocus) button?.focus();
  }, [onClose]);
  return (
    <div
      ref={ref}
      className={cn('min-h-0', PLACEMENT_CLASS[placement])}
      data-comments-placement={placement}
      onPointerEnter={onEngage}
      onFocusCapture={onEngage}
    >
      <CommentsPanel onClose={close} focusThreadId={focusThreadId} focusCommentId={focusCommentId} />
    </div>
  );
}
