/**
 * Whether `ObjectGrid` folds its inline primary row actions into the row's
 * "⋮" menu (objectstack#33230), and whether the Actions column leaves the
 * right edge for the row-edge overlay (objectstack#40009).
 *
 * The Actions column is pinned to the scroll box's right edge
 * (`./objectGridActionsColumn`), so while the table overflows the box the
 * column sits over whichever data column reaches that edge at rest. An inline
 * primary button roughly doubles the column (one button beside the "⋮"
 * trigger), and in a narrow host — a related list enlarged inside a record
 * drawer — that width alone can tip a table whose data columns fit into one
 * that overflows, and put the pinned column over the last data column.
 *
 * The rule: inline buttons are drawn only while the table fits its scroll box
 * with them. A table that overflows with them folds them: each primary action
 * moves to the top of its row's "⋮" menu (`planRowActionMenu`'s inline budget
 * of 0), so no action is dropped, and the pinned column shrinks to the
 * trigger. The buttons come back once the box is as wide as the table was with
 * them.
 *
 * Where the table still overflows menu-only, a column pinned to the right edge
 * would sit over the data column that reaches that edge at rest. So while the
 * table overflows, the Actions column is drawn as the overlay instead
 * (`actionsOverlay`): a column of no width whose cells hold the row's actions
 * at the row's right edge, shown only on hover, on focus and while the row's
 * menu is open, so nothing covers a data column at rest. It goes back to the
 * right edge once the box is as wide as the table was when it moved. The move
 * takes the column's whole width out of the table, so the way back reads the
 * width recorded before the move and the two placements cannot flip-flop.
 *
 * Every reading is taken once the table's size has held for two frames: the
 * table re-sizes its columns from what their cells drew over several passes,
 * and a decision taken mid-pass would read a width the table never settles at.
 */

import * as React from 'react';

/** Sub-pixel rounding is not an overflow. */
const OVERFLOW_SLACK_PX = 1;
/** Frames the table's size must hold before it is read. */
const SETTLED_FRAMES = 2;

/**
 * Reads the grid's table scroll box under the element `hostRef` is attached
 * to and answers whether the inline row actions fold and whether the Actions
 * column is drawn as the overlay. Starts unfolded, and starts again unfolded
 * whenever `rows` or `columnsKey` change; the column's placement is kept
 * across those changes and read again from the widths they draw, so a refresh
 * does not move it to the right edge and back.
 */
export function useInlineRowActionFold(rows: unknown, columnsKey: string): {
  hostRef: (element: HTMLElement | null) => void;
  folded: boolean;
  actionsOverlay: boolean;
} {
  const [folded, setFolded] = React.useState(false);
  // The decision the readings act on, written only where it is made.
  const foldedRef = React.useRef(false);
  // While folded: the table's width with the buttons, read when it folded.
  const unfoldedWidthRef = React.useRef(0);
  const [actionsOverlay, setActionsOverlay] = React.useState(false);
  const overlayRef = React.useRef(false);
  // While the overlay is drawn: the table's width with the column at the right edge.
  const pinnedWidthRef = React.useRef(0);

  React.useLayoutEffect(() => {
    unfoldedWidthRef.current = 0;
    foldedRef.current = false;
    setFolded(false);
  }, [rows, columnsKey]);

  // The host is watched from its ref, not held in state: mounting it must not
  // draw the grid a second time before its first paint.
  const detachRef = React.useRef<(() => void) | null>(null);
  const hostRef = React.useCallback((host: HTMLElement | null) => {
    detachRef.current?.();
    detachRef.current = null;
    if (!host || typeof window === 'undefined') return;
    let resizes: ResizeObserver | null = null;
    let mounts: MutationObserver | null = null;
    let watched: HTMLElement | null = null;
    let frame = 0;
    let lastSize = '';
    let heldFrames = 0;

    const decide = (next: boolean) => {
      if (next === foldedRef.current) return;
      foldedRef.current = next;
      setFolded(next);
    };
    const overlay = (next: boolean, tableWidth: number) => {
      if (next === overlayRef.current) return;
      overlayRef.current = next;
      if (next) pinnedWidthRef.current = tableWidth;
      setActionsOverlay(next);
    };
    const read = (box: HTMLElement) => {
      const boxWidth = box.clientWidth;
      if (boxWidth <= 0) return;
      const tableWidth = box.scrollWidth;
      const overflow = tableWidth - boxWidth;
      if (foldedRef.current) {
        if (boxWidth >= unfoldedWidthRef.current) {
          // The buttons fit again, so the table fits at the right edge too.
          overlay(false, tableWidth);
          decide(false);
          return;
        }
      } else if (overflow > OVERFLOW_SLACK_PX && box.querySelector('[data-testid^="row-action-inline-"]')) {
        // Fold first: the column's placement is read from the menu-only face,
        // once it has drawn, whether or not the fold resizes the box.
        unfoldedWidthRef.current = tableWidth;
        decide(true);
        schedule();
        return;
      }
      if (!box.querySelector('th[data-column-key="_actions"]')) return;
      if (!overlayRef.current) {
        if (overflow > OVERFLOW_SLACK_PX) overlay(true, tableWidth);
      } else if (boxWidth >= pinnedWidthRef.current) {
        overlay(false, tableWidth);
      }
    };
    const tick = () => {
      frame = 0;
      const box = watched;
      if (!box || !box.isConnected) return;
      const size = `${box.clientWidth}:${box.scrollWidth}`;
      heldFrames = size === lastSize ? heldFrames + 1 : 0;
      lastSize = size;
      if (heldFrames >= SETTLED_FRAMES) {
        read(box);
        return;
      }
      frame = window.requestAnimationFrame(tick);
    };
    const schedule = () => {
      heldFrames = 0;
      if (!frame) frame = window.requestAnimationFrame(tick);
    };
    const watch = (box: HTMLElement) => {
      watched = box;
      schedule();
      if (typeof ResizeObserver === 'undefined') return;
      resizes = new ResizeObserver(schedule);
      resizes.observe(box);
      const table = box.querySelector('table');
      if (table) resizes.observe(table);
    };
    const findBox = () => host.querySelector<HTMLElement>('[data-table-scroll-box]');
    const box = findBox();
    if (box) {
      watch(box);
    } else if (typeof MutationObserver !== 'undefined') {
      // The table can mount after the grid does: wait for its scroll box.
      mounts = new MutationObserver(() => {
        const found = findBox();
        if (!found) return;
        mounts?.disconnect();
        mounts = null;
        watch(found);
      });
      mounts.observe(host, { childList: true, subtree: true });
    }
    detachRef.current = () => {
      if (frame) window.cancelAnimationFrame(frame);
      mounts?.disconnect();
      resizes?.disconnect();
    };
  }, []);

  return { hostRef, folded, actionsOverlay };
}
