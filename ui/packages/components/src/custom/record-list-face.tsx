/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a list under an open record reads from the record drawer around it
 * (objectstack#27545): which of its rows is the record the drawer shows.
 *
 * It is published by `NavigationOverlay` around the `mainContent` it is handed
 * (the list), so a list under no drawer reads the default: no row is the open
 * one. The narrowed list faces (`columns`, `cards`) a list drew beside the
 * split pane retired with it (objectstack#28915): the list keeps its full
 * width under the drawer.
 *
 * The open row is a store, not a context value: the drawer changes record on
 * every row click and every `↑` / `↓` step, and a context value would re-render
 * the whole list each time. Each row subscribes to its own answer instead, so
 * a step re-renders the row it leaves and the row it reaches, never the list.
 */

import * as React from 'react';

interface ActiveListRecordStore {
  get(): string | null;
  set(recordId: string | null): void;
  subscribe(listener: () => void): () => void;
  /**
   * Whether `recordId` is the first record this drawer opened over the list
   * and no other record has been opened since (objectstack#37029).
   */
  isOnlyRecordOpened(recordId: string): boolean;
}

function createActiveListRecordStore(initial: string | null): ActiveListRecordStore {
  let current = initial;
  let first = initial;
  let movedOn = false;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (recordId) => {
      if (recordId === current) return;
      if (recordId !== null) {
        if (first === null) first = recordId;
        else if (recordId !== first) movedOn = true;
      }
      current = recordId;
      listeners.forEach((listener) => listener());
    },
    isOnlyRecordOpened: (recordId) => !movedOn && first === recordId,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const ActiveListRecordContext = React.createContext<ActiveListRecordStore | null>(null);

const NO_SUBSCRIPTION = () => () => {};

/** A list row's record id as the drawer names it: `id`, else `_id`, as text. */
export function listRecordIdOf(row: unknown): string | null {
  const record = row as { id?: unknown; _id?: unknown } | null | undefined;
  const id = record?.id ?? record?._id;
  return (typeof id === 'string' && id !== '') || typeof id === 'number' ? String(id) : null;
}

/**
 * Publishes which row of the list below is the open record. Changing
 * `recordId` notifies the rows that subscribed through
 * {@link useIsActiveListRecord}; it re-renders nothing else below.
 */
export function ActiveListRecordProvider({
  recordId,
  children,
}: {
  recordId: string | null | undefined;
  children: React.ReactNode;
}) {
  const [store] = React.useState(() => createActiveListRecordStore(recordId ?? null));
  // After the commit, never during render: notifying a subscribed row while
  // this provider renders would update another component mid-render.
  React.useLayoutEffect(() => {
    store.set(recordId ?? null);
  }, [store, recordId]);
  return <ActiveListRecordContext.Provider value={store}>{children}</ActiveListRecordContext.Provider>;
}

/** Whether the row of `recordId` is the record the drawer over the list shows. */
export function useIsActiveListRecord(recordId: string | null): boolean {
  const store = React.useContext(ActiveListRecordContext);
  return React.useSyncExternalStore(
    store ? store.subscribe : NO_SUBSCRIPTION,
    () => !!store && recordId !== null && store.get() === recordId,
    () => false,
  );
}

/**
 * Marks a list that is returning to a scroll position it kept
 * (objectstack#37029). Written by `ListView` in @object-ui/plugin-list on its
 * root, spelled the same there; read here, so the two packages share no
 * import.
 */
const KEPT_POSITION_SELECTOR = '[data-list-kept-position]';

/**
 * The open row's DOM side: once its row becomes the open record — a row click,
 * a step, a deep link — it is scrolled into view, by the least distance.
 *
 * objectstack#37029 — except on a return to a list that kept its scroll
 * position (browser Back to an entry whose drawer was open): there the list
 * restores the position the reader left, and the drawer's record — the only
 * one opened since the list came back — is not scrolled over it. The first
 * row click or step to another record scrolls as before.
 */
export function useScrollActiveListRecordIntoView<T extends HTMLElement>(active: boolean, recordId?: string | null) {
  const ref = React.useRef<T | null>(null);
  const store = React.useContext(ActiveListRecordContext);
  React.useLayoutEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el || typeof el.scrollIntoView !== 'function') return;
    if (store && recordId != null && store.isOnlyRecordOpened(recordId) && el.closest(KEPT_POSITION_SELECTOR)) return;
    el.scrollIntoView({ block: 'nearest' });
  }, [active, recordId, store]);
  return ref;
}

/**
 * One list row's subscription to the open record: `children` draws the row,
 * told whether it is the open one and handed the ref that scrolls it into
 * view. Only this component re-renders when its answer changes.
 */
export function ActiveListRow<T extends HTMLElement = HTMLTableRowElement>({
  recordId,
  children,
}: {
  recordId: string | null;
  children: (active: boolean, ref: React.RefObject<T | null>) => React.ReactNode;
}) {
  const active = useIsActiveListRecord(recordId);
  const ref = useScrollActiveListRecordIntoView<T>(active, recordId);
  return <>{children(active, ref)}</>;
}
