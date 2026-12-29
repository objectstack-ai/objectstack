/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { createDrawnActionsStore } from './drawn-actions-store';
import type { RecordHeaderDrawnAction, RecordHeaderDrawnActions } from './record-header-drawn-actions';

/**
 * The selected rows of a list page, and the actions its selection bar draws
 * for them (objectstack#43809). The bar reports, the console's command palette
 * reads; nothing about an action is worked out a second time.
 *
 * A module store: the bar sits inside the list's grid and the palette beside
 * the page, so no component renders both.
 */
const actions = createDrawnActionsStore();

const counts = new Map<object, number>();
const countListeners = new Set<() => void>();
let count = 0;

function setCount(source: object, next: number | null): void {
  if (next === null) counts.delete(source);
  else counts.set(source, next);
  // One list is on a list page; the last to report is the one drawn.
  const latest = Array.from(counts.values()).pop() ?? 0;
  if (latest === count) return;
  count = latest;
  for (const listener of countListeners) listener();
}

/**
 * The selection bar's side: say that `selected` rows are ticked, and get the
 * sink its actions are reported to (`useReportDrawnHeaderActions`). `null`: this
 * bar is not a list page's, or nothing is ticked, so nothing is told and there
 * is no sink.
 */
export function useReportListSelection(selected: number | null): RecordHeaderDrawnActions | undefined {
  const [source] = React.useState<object>(() => ({}));
  React.useLayoutEffect(() => setCount(source, selected), [source, selected]);
  React.useLayoutEffect(() => () => setCount(source, null), [source]);
  return selected === null ? undefined : actions;
}

/** What a list page's selection bar shows. */
export interface ListSelection {
  /** How many records an action runs on. */
  count: number;
  /** The bar's actions, its More included, in its order. */
  actions: readonly RecordHeaderDrawnAction[];
}

const NONE: ListSelection = { count: 0, actions: [] };

function subscribeCount(listener: () => void): () => void {
  countListeners.add(listener);
  return () => {
    countListeners.delete(listener);
  };
}

/** The palette's side: the list page's selection; empty, and no re-render, while `enabled` is false. */
export function useListSelection(enabled: boolean): ListSelection {
  const readCount = () => (enabled ? count : 0);
  const readActions = () => (enabled ? actions.getSnapshot() : NONE.actions);
  const selected = React.useSyncExternalStore(subscribeCount, readCount, readCount);
  const drawn = React.useSyncExternalStore(actions.subscribe, readActions, readActions);
  return selected > 0 ? { count: selected, actions: drawn } : NONE;
}
