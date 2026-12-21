// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The opener of the console's in-place 「新建空白应用」 dialog
 * (`NewPackageDialogHost`, `NewBlankAppDialog`), kept apart from the host so a
 * door that only asks for the opener does not reach the dialog's module graph.
 *
 * @module
 */

import * as React from 'react';

/** Opens the console's 「新建空白应用」 dialog over the current page. */
export type OpenNewPackageDialog = () => void;

export const NewPackageDialogContext = React.createContext<OpenNewPackageDialog | null>(null);

/**
 * The opener, or `null` outside a `NewPackageDialogHost` (an embedding
 * host that mounts the app-shell pages without the console shell); a door
 * then keeps its link.
 */
export function useOpenNewPackageDialog(): OpenNewPackageDialog | null {
  return React.useContext(NewPackageDialogContext);
}

/**
 * A link's click handler that opens the dialog in place instead of following
 * the link. A modified click (new tab or window) still follows it.
 */
export function openInPlaceClick(open: OpenNewPackageDialog): (e: React.MouseEvent) => void {
  return (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open();
  };
}
