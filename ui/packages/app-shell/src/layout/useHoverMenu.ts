// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A dropdown menu that also opens when a mouse rests on its trigger
 * (objectstack#46242), and closes when the mouse has left both. A click, a tap
 * and the keyboard open it as they do any menu.
 *
 * Opened by the mouse alone, the menu takes nothing from the page: it is not
 * modal, it does not move the focus on opening, and on closing the focus goes
 * back to where it was. It does not open while a field of the page is typed in,
 * because a menu's items take the focus from under the mouse. A press on the
 * trigger, a key or a field used inside keeps it open until it is dismissed
 * like any menu.
 *
 * Once closed, it stays closed until the mouse has left the trigger: a modal
 * menu hands the pointer back to the page on closing, and a mouse that never
 * moved then enters the trigger again.
 *
 * @module
 */

import * as React from 'react';

/** How long the mouse rests on the trigger before the menu opens. */
export const MENU_HOVER_OPEN_DELAY_MS = 180;
/** How long the mouse may be away from trigger and menu, on its way from one to the other. */
export const MENU_HOVER_CLOSE_DELAY_MS = 250;

type How = 'hover' | 'press';

/** Whether the reader is typing in a field of the page. */
function isTyping(): boolean {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset'].includes(el.type);
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
}

export interface HoverMenu {
  open: boolean;
  /** False while the menu is the mouse's: a modal menu would block the page under it. */
  modal: boolean;
  /** The mouse opened it: nothing inside may take the focus by itself. */
  byHover: boolean;
  onOpenChange: (open: boolean) => void;
  triggerProps: React.ComponentPropsWithoutRef<'button'>;
  /** Spread on the menu's content; the focus events are the primitive's, which its wrapper does not type. */
  contentProps: Record<string, unknown>;
}

export function useHoverMenu({ enabled, onClose }: { enabled: boolean; onClose?: () => void }): HoverMenu {
  // `how` outlasts the closing, whose animation would restart if the menu turned modal then.
  const [{ isOpen, how }, setState] = React.useState<{ isOpen: boolean; how: How }>({ isOpen: false, how: 'press' });
  const pinned = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const trigger = React.useRef<HTMLElement | null>(null);
  const content = React.useRef<HTMLElement | null>(null);
  const focusBefore = React.useRef<HTMLElement | null>(null);

  const stopTimer = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  React.useEffect(() => stopTimer, []);

  // Where the mouse is, also while a modal menu keeps the trigger from hearing it.
  const mouse = React.useRef<{ x: number; y: number } | null>(null);
  const heldShut = React.useRef(false);
  const mouseOnTrigger = () => {
    const at = mouse.current;
    const box = trigger.current?.getBoundingClientRect();
    return !!at && !!box && at.x >= box.left && at.x < box.right && at.y >= box.top && at.y < box.bottom;
  };
  React.useEffect(() => {
    if (!enabled) return undefined;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      mouse.current = { x: event.clientX, y: event.clientY };
      if (heldShut.current && !mouseOnTrigger()) heldShut.current = false;
    };
    document.addEventListener('pointermove', onMove, { capture: true, passive: true });
    return () => document.removeEventListener('pointermove', onMove, { capture: true });
  }, [enabled]);

  const open = (by: How) => {
    stopTimer();
    pinned.current = by === 'press';
    focusBefore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setState({ isOpen: true, how: by });
  };
  const close = () => {
    stopTimer();
    heldShut.current = mouseOnTrigger();
    setState((prev) => ({ ...prev, isOpen: false }));
    onClose?.();
  };
  const pin = () => {
    stopTimer();
    pinned.current = true;
  };
  const leave = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    stopTimer();
    if (!isOpen || pinned.current) return;
    timer.current = setTimeout(close, MENU_HOVER_CLOSE_DELAY_MS);
  };

  const byHover = how === 'hover';

  return {
    open: isOpen,
    modal: !byHover,
    byHover,
    onOpenChange: (next) => {
      if (next === isOpen) return;
      if (next) open('press');
      else close();
    },
    triggerProps: enabled
      ? {
          onPointerEnter: (event) => {
            trigger.current = event.currentTarget;
            if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
            stopTimer();
            if (isOpen || heldShut.current) return;
            timer.current = setTimeout(() => {
              if (!isTyping()) open('hover');
            }, MENU_HOVER_OPEN_DELAY_MS);
          },
          onPointerLeave: leave,
          onPointerDown: (event) => {
            stopTimer();
            // The first press on a menu the mouse opened keeps it: the reader
            // who presses the name wants the menu, not to lose the one they see.
            if (!isOpen || !byHover || pinned.current || event.button !== 0) return;
            event.preventDefault();
            pin();
            content.current?.focus({ preventScroll: true });
          },
          onKeyDown: (event) => {
            if (!isOpen || !byHover || !['Enter', ' ', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            pin();
            content.current?.focus({ preventScroll: true });
          },
        }
      : {},
    contentProps: byHover
      ? {
          ref: content,
          onPointerEnter: stopTimer,
          onPointerLeave: leave,
          onKeyDownCapture: pin,
          onFocusCapture: (event: React.FocusEvent<HTMLElement>) => {
            if (event.target instanceof HTMLInputElement) pin();
          },
          onOpenAutoFocus: (event: Event) => event.preventDefault(),
          onPointerDownOutside: (event: Event) => {
            // A press on the trigger is the trigger's to answer.
            if (trigger.current?.contains(event.target as Node)) event.preventDefault();
          },
          onCloseAutoFocus: (event: Event) => {
            event.preventDefault();
            // Only a focus the menu took is given back: a page opened from it, or a field pressed outside it, keeps its own.
            const focused = document.activeElement;
            if (focused !== null && focused !== document.body && !content.current?.contains(focused)) return;
            // A menu the reader took over ends on its trigger, as any menu does.
            const back = pinned.current ? trigger.current : focusBefore.current;
            if (back?.isConnected) back.focus({ preventScroll: true });
          },
        }
      : {},
  };
}
