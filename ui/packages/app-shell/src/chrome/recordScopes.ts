// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The records on screen, and which of them is on top (objectstack#43809): the
 * record page, and a record opened in a drawer or a pane over it or over a
 * list. The ⌘K palette lists the top record's actions and names it in its
 * chip; the single keys `E`, `T` and `N` act on it alone.
 *
 * Each record view holds a store its header and its page report what they draw
 * to (`RecordHeaderState.drawnActions`). They own the order, the label, the
 * icon, the disabled verdict with its reason, and the run: pressing a palette
 * row or a key runs the control's own handler, so its confirmation and its
 * parameter dialog are the page's. Nothing here judges an action.
 *
 * A module store for the reason `paletteCommands` gives: the record sits on a
 * different branch of the tree from the palette.
 *
 * @module
 */

import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { createDrawnActionsStore, type DrawnActionsStore, type RecordHeaderDrawnAction } from '@object-ui/components';

/** One record on screen. */
export interface RecordScope {
  /** The app segment of the address it is shown under. */
  appSegment: string | undefined;
  objectName: string;
  recordId: string;
  /** The record's title, once it is known. */
  title?: string;
  /** What the record's header and page draw. */
  actions: DrawnActionsStore;
}

interface Holding {
  /** Drawn in a drawer or a pane, so above any page. */
  embedded: boolean;
  scope: RecordScope | null;
}

const holdings: Holding[] = [];
const listeners = new Set<() => void>();
let top: RecordScope | null = null;

function commit(): void {
  // Embedded first, whatever mounted first: a page opened with its drawer
  // (`?recordId=`) mounts the drawer's record before itself.
  const latest = [...holdings].reverse();
  const holding = latest.find((h) => h.embedded) ?? latest[0];
  const next = holding?.scope ?? null;
  if (next === top) return;
  top = next;
  for (const listener of listeners) listener();
}

/**
 * The record view's side: the view shows this record while it is mounted.
 * Returns the store its controls report to.
 */
export function useRecordScope(
  record: { appSegment: string | undefined; objectName: string | undefined; recordId: string | undefined; title: string | undefined },
  embedded: boolean,
): DrawnActionsStore {
  const { appSegment, objectName, recordId, title } = record;
  const [actions] = useState(createDrawnActionsStore);
  const [holding] = useState<Holding>(() => ({ embedded, scope: null }));
  useLayoutEffect(() => {
    holdings.push(holding);
    return () => {
      holdings.splice(holdings.indexOf(holding), 1);
      commit();
    };
  }, [holding]);
  useLayoutEffect(() => {
    holding.embedded = embedded;
    holding.scope = objectName && recordId ? { appSegment, objectName, recordId, title, actions } : null;
    commit();
  }, [holding, embedded, appSegment, objectName, recordId, title, actions]);
  return actions;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The record on top; `null` when none is shown, and always, with no re-render, while `enabled` is false. */
export function useTopRecordScope(enabled: boolean): RecordScope | null {
  const read = () => (enabled ? top : null);
  return useSyncExternalStore(subscribe, read, read);
}

/** Is the record reporting to `actions` the one on top? */
export function useIsTopRecord(actions: DrawnActionsStore): boolean {
  const read = () => top?.actions === actions;
  return useSyncExternalStore(subscribe, read, read);
}

const NO_ACTIONS: readonly RecordHeaderDrawnAction[] = [];
const subscribeNothing = () => () => {};

/** What a record draws now, off its store; none without one. */
export function useDrawnActions(actions: DrawnActionsStore | undefined): readonly RecordHeaderDrawnAction[] {
  const read = actions ? actions.getSnapshot : () => NO_ACTIONS;
  return useSyncExternalStore(actions ? actions.subscribe : subscribeNothing, read, read);
}
