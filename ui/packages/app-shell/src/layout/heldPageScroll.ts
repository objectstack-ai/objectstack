// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46603 — a page held in Design mode (`./DesignModePageHold.tsx`)
 * can still be scrolled where it scrolls inside a box of its own.
 *
 * The hold stays what it is: the page is `inert`, so no press, key, drop or
 * focus reaches it, and the browser gives a wheel or a touch over it to the
 * element around it. That element listens here, looks up by position which
 * scrolling box of the page lies under the pointer, and moves that box's
 * scroll offset. Nothing else of the page is touched and no event is handed on
 * to it. Where no box of the page can move that way the gesture is left alone,
 * and the inset scrolls as it does for any page.
 */

import * as React from 'react';

/** What an arrow key moves, as browsers do. */
const LINE = 40;
/** What a wheel's line is worth where the browser counts in lines. */
const WHEEL_LINE = 16;

const overflowAxis = (value: string) => value === 'auto' || value === 'scroll';

function scrolls(el: Element): boolean {
  // The cheap reads first: almost every element of a page ends here.
  const tall = el.scrollHeight > el.clientHeight;
  const wide = el.scrollWidth > el.clientWidth;
  if (!tall && !wide) return false;
  const style = getComputedStyle(el);
  return (
    style.visibility !== 'hidden' &&
    ((tall && overflowAxis(style.overflowY)) || (wide && overflowAxis(style.overflowX)))
  );
}

/** `box` and the page's scrolling boxes around it, innermost first. */
function outward(page: HTMLElement, box: Element): Element[] {
  const boxes: Element[] = [];
  for (let el: Element | null = box; el && el !== page; el = el.parentElement) {
    if (scrolls(el)) boxes.push(el);
  }
  return boxes;
}

function holdsPoint(el: Element, x: number, y: number): boolean {
  const r = el.getBoundingClientRect();
  return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
}

/** Whether nothing between `box` and the page clips it away from the point. */
function shownAt(page: HTMLElement, box: Element, x: number, y: number): boolean {
  for (let el: Element | null = box; el && el !== page; el = el.parentElement) {
    if ((el === box || getComputedStyle(el).overflow !== 'visible') && !holdsPoint(el, x, y)) return false;
  }
  return true;
}

/** The page's scrolling boxes under a point, innermost first. */
function boxesAt(page: HTMLElement, x: number, y: number): Element[] {
  const all = page.querySelectorAll('*');
  for (let i = all.length - 1; i >= 0; i--) {
    const el = all[i]!;
    if (scrolls(el) && shownAt(page, el, x, y)) return outward(page, el);
  }
  return [];
}

/** The page's largest box that scrolls up and down, with the ones around it. */
function mainBoxes(page: HTMLElement): Element[] {
  let main: Element | null = null;
  let size = 0;
  for (const el of page.querySelectorAll('*')) {
    const area = el.clientWidth * el.clientHeight;
    if (area > size && el.scrollHeight > el.clientHeight && scrolls(el)) {
      main = el;
      size = area;
    }
  }
  return main ? outward(page, main) : [];
}

/** Moves the first of `boxes` with room that way; whether one had any. */
function move(boxes: readonly Element[], dx: number, dy: number): boolean {
  const down = Math.abs(dy) >= Math.abs(dx);
  const by = down ? dy : dx;
  if (by === 0) return false;
  for (const box of boxes) {
    const style = getComputedStyle(box);
    if (!overflowAxis(down ? style.overflowY : style.overflowX)) continue;
    const range = down ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth;
    const from = !down && style.direction === 'rtl' ? -range : 0;
    const at = down ? box.scrollTop : box.scrollLeft;
    // A scaled screen leaves the offset a fraction short of the end.
    if (by > 0 ? from + range - at < 1 : at - from < 1) continue;
    const next = Math.min(from + range, Math.max(from, at + by));
    if (down) box.scrollTop = next;
    else box.scrollLeft = next;
    return true;
  }
  return false;
}

/** What a scroll key asks of `box`, or null for any other key. */
function keyStep(event: KeyboardEvent, box: Element): [dx: number, dy: number] | null {
  const page = box.clientHeight * 0.875;
  switch (event.key) {
    case 'PageDown': return [0, page];
    case 'PageUp': return [0, -page];
    case ' ': return [0, event.shiftKey ? -page : page];
    case 'End': return [0, box.scrollHeight];
    case 'Home': return [0, -box.scrollHeight];
    case 'ArrowDown': return [0, LINE];
    case 'ArrowUp': return [0, -LINE];
    case 'ArrowRight': return [LINE, 0];
    case 'ArrowLeft': return [-LINE, 0];
    default: return null;
  }
}

/** Scrolls the boxes of the inert `page` from `around`, its parent; returns the undo. */
function scrollHeldPage(page: HTMLElement, around: HTMLElement): () => void {
  // The boxes the reader last pointed at: a key moves these, as in a live page.
  let pointed: Element[] = [];
  let touch: { id: number; x: number; y: number; ours: boolean | null } | null = null;

  // A pointer over the inert page lands on `around` itself. Over anything that
  // lies on the page (a panel, a menu) it lands there, and is not ours.
  const onWheel = (event: WheelEvent) => {
    if (event.target !== around || event.defaultPrevented || event.ctrlKey) return;
    pointed = boxesAt(page, event.clientX, event.clientY);
    const inner = pointed[0];
    if (!inner) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? inner.clientHeight
      : 1;
    if (move(pointed, event.deltaX * unit, event.deltaY * unit)) event.preventDefault();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.target === around) pointed = boxesAt(page, event.clientX, event.clientY);
  };

  const onTouchStart = (event: TouchEvent) => {
    const finger = event.touches[0];
    touch = null;
    if (event.touches.length !== 1 || !finger || finger.target !== around) return;
    pointed = boxesAt(page, finger.clientX, finger.clientY);
    touch = { id: finger.identifier, x: finger.clientX, y: finger.clientY, ours: null };
  };
  const onTouchMove = (event: TouchEvent) => {
    const finger = event.touches[0];
    if (!touch || event.touches.length !== 1 || finger?.identifier !== touch.id) return;
    if (touch.ours === false) return;
    const moved = move(pointed, touch.x - finger.clientX, touch.y - finger.clientY);
    // The first move says whose the gesture is: a box's, or the inset's.
    touch = { id: touch.id, x: finger.clientX, y: finger.clientY, ours: touch.ours ?? moved };
    if (touch.ours && event.cancelable) event.preventDefault();
  };
  const onTouchEnd = () => {
    touch = null;
  };

  // A key is the page's only while nothing else has the focus: a field of the
  // mode's panel, an open menu or a dialog keeps its own.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const focus = document.activeElement;
    if (focus && focus !== document.body && focus !== around) return;
    const last = pointed.filter((box) => page.contains(box));
    const boxes = last.length > 0 ? last : mainBoxes(page);
    const step = boxes[0] && keyStep(event, boxes[0]);
    if (step && move(boxes, ...step)) event.preventDefault();
  };

  const stop = new AbortController();
  const { signal } = stop;
  around.addEventListener('wheel', onWheel, { passive: false, signal });
  around.addEventListener('pointerdown', onPointerDown, { signal });
  around.addEventListener('touchstart', onTouchStart, { passive: true, signal });
  around.addEventListener('touchmove', onTouchMove, { passive: false, signal });
  around.addEventListener('touchend', onTouchEnd, { signal });
  around.addEventListener('touchcancel', onTouchEnd, { signal });
  window.addEventListener('keydown', onKeyDown, { signal });
  return () => stop.abort();
}

/** Lets the boxes inside the held (`inert`) page `ref` stands on be scrolled. */
export function useHeldPageScroll(ref: React.RefObject<HTMLElement | null>, held: boolean): void {
  React.useEffect(() => {
    const page = ref.current;
    const around = page?.parentElement;
    return held && page && around ? scrollHeldPage(page, around) : undefined;
  }, [ref, held]);
}
