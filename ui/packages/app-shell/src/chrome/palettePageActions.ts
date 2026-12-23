// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record page's actions in the ⌘K palette (objectstack#43809): every entry
 * the record's header draws, its `⋯` and a pending approval's levers included,
 * as the header itself reports them (`RecordHeaderState.drawnActions`).
 *
 * The header owns the order, the label, the icon, the disabled verdict with
 * its reason, and the run: pressing a palette row runs the control's own
 * handler, so its confirmation and its parameter dialog are the page's.
 * Nothing here filters, orders or judges an action.
 *
 * A module store for the reason `paletteCommands` gives: the header sits on a
 * different branch of the tree from the palette.
 *
 * @module
 */

import { useSyncExternalStore } from 'react';
import { createDrawnActionsStore, type RecordHeaderDrawnAction, type RecordHeaderDrawnActions } from '@object-ui/components';

const NO_ACTIONS: readonly RecordHeaderDrawnAction[] = [];

const store = createDrawnActionsStore();

/** Where a record page's header reports the entries it draws. */
export const palettePageActions: RecordHeaderDrawnActions = store;

/** The entries the record page's header draws right now; none, and no re-render, while `enabled` is false. */
export function usePalettePageActions(enabled: boolean): readonly RecordHeaderDrawnAction[] {
  const read = () => (enabled ? store.getSnapshot() : NO_ACTIONS);
  return useSyncExternalStore(store.subscribe, read, read);
}
