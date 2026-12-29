/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Dragging over cells to select a range (objectstack#45404): the pointer from
 * the press on a cell to its release. DOM only; the table says what a cell
 * under the pointer means.
 */
import type { CellPosition } from './dataTableCellRange';

/** How far the pointer moves before a press is a drag, in pixels. */
const DRAG_THRESHOLD = 4;
/** How close to the edge of the scroll box the pointer scrolls it, and how fast at most, in pixels. */
const SCROLL_EDGE = 32;
const SCROLL_STEP = 18;

/** The nearest box around `el` that scrolls either way, or `null`. */
function scrollBoxOf(el: Element): HTMLElement | null {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(box);
    const scrolls = (overflow: string, size: number, shown: number) => /auto|scroll/.test(overflow) && size > shown;
    if (scrolls(overflowY, box.scrollHeight, box.clientHeight) || scrolls(overflowX, box.scrollWidth, box.clientWidth)) return box;
  }
  return null;
}

/** How far to scroll along one axis for a pointer at `at` in a box from `start` to `end`. */
function scrollStep(at: number, start: number, end: number): number {
  if (at < start + SCROLL_EDGE) return -Math.min(SCROLL_STEP, Math.ceil((start + SCROLL_EDGE - at) / 2));
  if (at > end - SCROLL_EDGE) return Math.min(SCROLL_STEP, Math.ceil((at - end + SCROLL_EDGE) / 2));
  return 0;
}

/** The cell of `table` drawn at a point, or `null`. */
function cellAt(table: Element, x: number, y: number): CellPosition | null {
  const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-grid-cell]');
  if (!cell || cell.closest('table') !== table) return null;
  const [rowIndex, colIndex] = (cell.dataset.gridCell ?? '').split(':').map(Number);
  return Number.isInteger(rowIndex) && Number.isInteger(colIndex) ? { rowIndex, colIndex } : null;
}

export interface RangeDrag {
  /** The pointer left the pressed cell: the range begins there. */
  onStart: () => void;
  /** The range now ends on this cell. */
  onCell: (cell: CellPosition) => void;
  /** The button was released, or the drag was cut short; `dragged` says whether it began. */
  onEnd: (dragged: boolean) => void;
}

/**
 * Follow the pointer after a press on `pressed`. Nothing happens until it
 * reaches another cell, so a click, a double-click and selecting a word inside
 * one cell stay the browser's. The click that ends a drag opens nothing.
 * Answers the call that stops following.
 */
export function followRangeDrag(
  press: { clientX: number; clientY: number },
  table: Element,
  pressed: CellPosition,
  drag: RangeDrag,
): () => void {
  let dragged = false;
  let last = pressed;
  let pointer = { x: press.clientX, y: press.clientY };
  let frame = 0;
  const box = scrollBoxOf(table);

  const read = () => {
    const bounds = box?.getBoundingClientRect();
    const x = bounds ? Math.min(Math.max(pointer.x, bounds.left + 1), bounds.right - 1) : pointer.x;
    const y = bounds ? Math.min(Math.max(pointer.y, bounds.top + 1), bounds.bottom - 1) : pointer.y;
    const at = cellAt(table, x, y);
    if (!at || (at.rowIndex === last.rowIndex && at.colIndex === last.colIndex)) return;
    if (!dragged) {
      dragged = true;
      drag.onStart();
      frame = requestAnimationFrame(scroll);
    }
    last = at;
    drag.onCell(at);
  };
  // While the pointer rests at an edge, the box goes on scrolling under it.
  const scroll = () => {
    if (box) {
      const bounds = box.getBoundingClientRect();
      const left = scrollStep(pointer.x, bounds.left, bounds.right);
      const top = scrollStep(pointer.y, bounds.top, bounds.bottom);
      if (left !== 0 || top !== 0) {
        box.scrollBy({ left, top });
        read();
      }
    }
    frame = requestAnimationFrame(scroll);
  };
  const onMove = (e: MouseEvent) => {
    // Released outside the window: no release was heard.
    if ((e.buttons & 1) === 0) { stop(); return; }
    pointer = { x: e.clientX, y: e.clientY };
    if (!dragged && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) < DRAG_THRESHOLD) return;
    read();
    if (dragged) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
    }
  };
  const onUp = () => {
    if (dragged) {
      // The browser clicks what the press and the release have in common (the
      // row, the table), which would open a record.
      const swallow = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    }
    stop();
  };
  const onNativeDrag = (e: DragEvent) => e.preventDefault();
  function stop() {
    cancelAnimationFrame(frame);
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('mouseup', onUp, true);
    document.removeEventListener('dragstart', onNativeDrag, true);
    drag.onEnd(dragged);
  }
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('mouseup', onUp, true);
  document.addEventListener('dragstart', onNativeDrag, true);
  return stop;
}
