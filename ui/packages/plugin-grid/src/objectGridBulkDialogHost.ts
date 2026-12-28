/**
 * The hand-off between a host list that draws panels in the grid's place (its
 * empty state, its error panel, its loading face) and the grid's bulk action
 * dialog (objectstack#44673). The dialog, with the result it shows, lives in
 * the grid: a host that takes the grid away while it is open takes away the
 * only report of which records failed.
 */

import { useLayoutEffect } from 'react';

/** What a host list hands the grid. A RUNTIME prop, never authored metadata. */
export interface ObjectGridBulkDialogHost {
  /**
   * Told `true` when the bulk action dialog opens and `false` when it closes
   * or the grid goes. Keep it stable: a new function is told again.
   */
  onOpenChange: (open: boolean) => void;
  /** The host draws its own panel now: the grid draws the open dialog and nothing else. */
  dialogOnly: boolean;
}

/** Tells the host whether the dialog is open, before the browser paints either face. */
export function useBulkDialogOpenReport(onOpenChange: ObjectGridBulkDialogHost['onOpenChange'] | undefined, open: boolean): void {
  useLayoutEffect(() => {
    if (!open || !onOpenChange) return undefined;
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);
}
