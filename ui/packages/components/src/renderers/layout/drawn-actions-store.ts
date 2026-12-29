/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { RecordHeaderDrawnAction, RecordHeaderDrawnActions } from './record-header-drawn-actions';

/** What the page draws now, held for a surface on another branch of the tree (objectstack#43809). */
export interface DrawnActionsStore extends RecordHeaderDrawnActions {
  /** For `useSyncExternalStore`: `listener` runs when what a row shows changes. */
  subscribe(listener: () => void): () => void;
  /** Every reported entry, sources by their order, one per key. Stable until a row changes. */
  getSnapshot(): readonly RecordHeaderDrawnAction[];
}

interface Holding {
  source: object;
  order: number;
  /** The source's latest entries; their `run`s change every render. */
  actions: readonly RecordHeaderDrawnAction[];
}

/** What a row shows, the handler left out: a new handler alone is not a change a reader draws. */
function shownState(actions: readonly RecordHeaderDrawnAction[]): string {
  return JSON.stringify(
    actions.map((a) => [a.key, a.label, a.icon ?? '', !!a.destructive, a.disabled, a.disabledReason ?? '']),
  );
}

/** A store of drawn actions: it orders and holds what is reported, and judges nothing. */
export function createDrawnActionsStore(): DrawnActionsStore {
  const holdings: Holding[] = [];
  const listeners = new Set<() => void>();
  let snapshot: readonly RecordHeaderDrawnAction[] = [];

  const commit = (): void => {
    const byKey = new Map<string, RecordHeaderDrawnAction>();
    for (const holding of [...holdings].sort((a, b) => a.order - b.order)) {
      for (const action of holding.actions) {
        if (byKey.has(action.key)) continue;
        byKey.set(action.key, {
          ...action,
          // Read at the press, so the handler is the control's latest render's.
          run: () => holding.actions.find((latest) => latest.key === action.key)?.run(),
        });
      }
    }
    snapshot = Array.from(byKey.values());
    for (const listener of listeners) listener();
  };

  return {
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
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
  };
}
