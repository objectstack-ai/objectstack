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
import type { RecordHeaderDrawnAction, RecordHeaderDrawnActions } from '@object-ui/components';

interface Holding {
  source: object;
  order: number;
  /** The source's latest entries; their `run`s change every render. */
  actions: readonly RecordHeaderDrawnAction[];
}

const NO_ACTIONS: readonly RecordHeaderDrawnAction[] = [];

const holdings: Holding[] = [];
const listeners = new Set<() => void>();
let snapshot: readonly RecordHeaderDrawnAction[] = NO_ACTIONS;

/** What a row shows, the handler left out: a new handler alone is not a change the palette draws. */
function shownState(actions: readonly RecordHeaderDrawnAction[]): string {
  return JSON.stringify(
    actions.map((a) => [a.key, a.label, a.icon ?? '', !!a.destructive, a.disabled, a.disabledReason ?? '']),
  );
}

function commit(): void {
  const byKey = new Map<string, RecordHeaderDrawnAction>();
  for (const holding of [...holdings].sort((a, b) => a.order - b.order)) {
    for (const action of holding.actions) {
      if (byKey.has(action.key)) continue;
      byKey.set(action.key, {
        ...action,
        // Read at the press, so the handler is the header's latest render's.
        run: () => holding.actions.find((latest) => latest.key === action.key)?.run(),
      });
    }
  }
  snapshot = Array.from(byKey.values());
  for (const listener of listeners) listener();
}

/** Where a record page's header reports the entries it draws. */
export const palettePageActions: RecordHeaderDrawnActions = {
  report(source, actions, order) {
    const at = holdings.findIndex((holding) => holding.source === source);
    if (!actions) {
      if (at < 0) return;
      holdings.splice(at, 1);
      commit();
      return;
    }
    if (at < 0) {
      holdings.push({ source, order, actions });
      commit();
      return;
    }
    const holding = holdings[at];
    const changed = holding.order !== order || shownState(holding.actions) !== shownState(actions);
    holding.order = order;
    holding.actions = actions;
    if (changed) commit();
  },
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The entries the record page's header draws right now; none, and no re-render, while `enabled` is false. */
export function usePalettePageActions(enabled: boolean): readonly RecordHeaderDrawnAction[] {
  const read = () => (enabled ? snapshot : NO_ACTIONS);
  return useSyncExternalStore(subscribe, read, read);
}
