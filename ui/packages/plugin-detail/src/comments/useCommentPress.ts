/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import type { CommentItemActions } from './CommentThread';

/** How long a press is held before it opens the comment's actions, in ms. */
export const COMMENT_LONG_PRESS_MS = 500;
/** How far a press may travel and still be a press, not a scroll, in px. */
export const COMMENT_PRESS_SLOP = 10;

/** A comment's own controls: a press on one of them is that control's, never the comment's tap. */
const OWN_CONTROL = 'button, a, input, textarea, select, [role="menuitem"], [contenteditable="true"]';

export interface CommentPressOptions {
  /** The comment was held (or its context menu asked for): open its actions. */
  onLongPress: (actions: CommentItemActions) => void;
  /** The comment was tapped outside its own controls (the phone's list: open the thread). */
  onTap?: (actions: CommentItemActions) => void;
  /**
   * A press began (a finger or the mouse went down, the context menu was asked
   * for, Enter or Space on a focused comment): the host may start asking what
   * the comment's actions take, so the answer is in by the time a hold opens
   * them.
   */
  onPressStart?: () => void;
}

export interface CommentPress {
  /** The handlers one comment's box takes (`CommentThread`'s `itemInteraction`). */
  bind: (actions: CommentItemActions) => React.HTMLAttributes<HTMLDivElement>;
}

/**
 * The phone's press on a comment (objectstack#36076 item 5): held for
 * {@link COMMENT_LONG_PRESS_MS} without travelling {@link COMMENT_PRESS_SLOP},
 * it opens the comment's actions, and the click that ends the hold does
 * nothing else. The context menu opens them too: Android's own long press,
 * the keyboard's menu key (Shift+F10) on a focused comment, a right click. A
 * tap outside the comment's own controls is `onTap`, and so is Enter on a
 * focused comment. Each of these first calls `onPressStart`, so the host can
 * begin asking what the comment's actions take before the hold completes. One
 * press at a time, so one record serves every comment: `fired` belongs to the
 * hold that set it, and the next press or key ends it.
 */
export function useCommentPress({ onLongPress, onTap, onPressStart }: CommentPressOptions): CommentPress {
  const press = React.useRef<{ timer: ReturnType<typeof setTimeout> | null; x: number; y: number; fired: boolean }>({
    timer: null,
    x: 0,
    y: 0,
    fired: false,
  });
  const latest = React.useRef({ onLongPress, onTap, onPressStart });
  React.useLayoutEffect(() => {
    latest.current = { onLongPress, onTap, onPressStart };
  });
  const cancel = React.useCallback(() => {
    const p = press.current;
    if (p.timer) clearTimeout(p.timer);
    p.timer = null;
  }, []);
  React.useEffect(() => cancel, [cancel]);

  const bind = React.useCallback(
    (actions: CommentItemActions): React.HTMLAttributes<HTMLDivElement> => {
      return {
        // Focusable, so the keyboard reaches the actions (its menu key) and the tap (Enter).
        tabIndex: 0,
        onPointerDown: (e) => {
          const p = press.current;
          p.fired = false;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          latest.current.onPressStart?.();
          cancel();
          p.x = e.clientX;
          p.y = e.clientY;
          p.timer = setTimeout(() => {
            p.timer = null;
            p.fired = true;
            latest.current.onLongPress(actions);
          }, COMMENT_LONG_PRESS_MS);
        },
        onPointerMove: (e) => {
          const p = press.current;
          if (!p.timer) return;
          if (Math.abs(e.clientX - p.x) > COMMENT_PRESS_SLOP || Math.abs(e.clientY - p.y) > COMMENT_PRESS_SLOP) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
        onPointerLeave: cancel,
        onContextMenu: (e) => {
          e.preventDefault();
          latest.current.onPressStart?.();
          const p = press.current;
          // The menu of a hold that opened the actions already.
          if (p.fired) return;
          // Under a held finger the menu is the hold, and its click is still to
          // come. The menu key and a right click bring no click.
          p.fired = p.timer !== null;
          cancel();
          latest.current.onLongPress(actions);
        },
        onClickCapture: (e) => {
          const p = press.current;
          if (!p.fired) return;
          // The click that ends a hold: the hold opened the actions, the click does nothing.
          p.fired = false;
          e.preventDefault();
          e.stopPropagation();
        },
        onClick: (e) => {
          const tap = latest.current.onTap;
          if (!tap) return;
          const target = e.target as Element | null;
          const control = target?.closest?.(OWN_CONTROL);
          if (control && e.currentTarget.contains(control)) return;
          tap(actions);
        },
        onKeyDown: (e) => {
          press.current.fired = false;
          if (e.target !== e.currentTarget || !latest.current.onTap) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            latest.current.onPressStart?.();
            latest.current.onTap(actions);
          }
        },
      };
    },
    [cancel],
  );
  return React.useMemo(() => ({ bind }), [bind]);
}
