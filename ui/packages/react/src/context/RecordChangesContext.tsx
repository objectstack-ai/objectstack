/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * RecordChangesContext — the one answer to "does this record page hold changes
 * that are not saved, or a save that has not landed?" (objectstack#44855).
 *
 * Whatever on the page holds such changes REPORTS them
 * ({@link useReportRecordChanges}): the inline-edit session, the body tables of
 * the edit state, a line-items panel, a grid whose cells save one by one. What
 * must not run over them READS the answer: every control that runs a declared
 * action on the page's record (`useRecordActionHold`), the shell's leave question
 * ({@link useRecordChangesHold}), and the page's own Edit
 * ({@link useDroppableRecordChanges}).
 *
 * A store read through `useSyncExternalStore`, not a context value: a reader
 * renders again only when the answer changes, never once per keystroke. The
 * nearest provider answers, so a record pane embedded in another page holds its
 * own actions alone. Without a provider (a list page, a dashboard) reports go
 * nowhere and nothing is held.
 */

import React from 'react';

/** What one part of the page holds. */
export interface RecordChangesReport {
  /** It holds changes nobody has saved. */
  unsaved: boolean;
  /**
   * It is saving. A part that holds changes AND is saving them reads as saving:
   * they are on their way, until a refusal leaves them unsaved.
   */
  saving: boolean;
  /**
   * Drop the changes and show what is stored. Handed by a part that keeps its
   * changes to itself, so the page can drop them once its user agreed (see
   * {@link useDroppableRecordChanges}). A part that ends its own changes (the
   * inline-edit session, by Cancel or Esc) hands none. Leaving the page asks
   * for every part that holds unsaved changes, whether it hands one or not.
   */
  discard?: () => void;
}

/** Why the page's record actions are held: `null` when they are not. */
export type RecordChangesHold = 'unsaved' | 'saving' | null;

interface RecordChangesStore {
  set: (part: object, report: RecordChangesReport) => void;
  remove: (part: object) => void;
  subscribe: (listener: () => void) => () => void;
  hold: () => RecordChangesHold;
  droppable: () => boolean;
  discard: () => void;
}

const isUnsaved = (report: RecordChangesReport): boolean => report.unsaved && !report.saving;

function createRecordChangesStore(): RecordChangesStore {
  const reports = new Map<object, RecordChangesReport>();
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) listener(); };
  const droppableReports = () => [...reports.values()].filter((r) => isUnsaved(r) && !!r.discard);
  return {
    set: (part, report) => {
      reports.set(part, report);
      notify();
    },
    remove: (part) => {
      if (reports.delete(part)) notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    hold: () => {
      const all = [...reports.values()];
      if (all.some(isUnsaved)) return 'unsaved';
      return all.some((r) => r.saving) ? 'saving' : null;
    },
    droppable: () => droppableReports().length > 0,
    discard: () => { for (const report of droppableReports()) report.discard?.(); },
  };
}

const RecordChangesContext = React.createContext<RecordChangesStore | null>(null);

/** The scope of one record page: what is reported below it is answered below it. */
export const RecordChangesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [store] = React.useState(createRecordChangesStore);
  return <RecordChangesContext.Provider value={store}>{children}</RecordChangesContext.Provider>;
};

/**
 * Report what the calling part holds, for as long as it is mounted. Nothing
 * outside a {@link RecordChangesProvider}.
 *
 * Reported in a LAYOUT effect: a cell that commits as the pointer goes down on
 * an action has the action held before the click arrives.
 */
export function useReportRecordChanges({ unsaved, saving, discard }: RecordChangesReport): void {
  const store = React.useContext(RecordChangesContext);
  const [part] = React.useState(() => ({}));
  const discardRef = React.useRef(discard);
  React.useLayoutEffect(() => { discardRef.current = discard; });
  const canDiscard = !!discard;
  React.useLayoutEffect(() => {
    if (!store) return;
    if (!unsaved && !saving) {
      store.remove(part);
      return;
    }
    store.set(part, {
      unsaved,
      saving,
      ...(canDiscard ? { discard: () => discardRef.current?.() } : {}),
    });
  }, [store, part, unsaved, saving, canDiscard]);
  React.useLayoutEffect(() => () => { store?.remove(part); }, [store, part]);
}

const NEVER_CHANGES = () => () => {};
const NOT_HELD = (): RecordChangesHold => null;
const NOTHING_TO_DROP = () => false;
const DISCARD_NOTHING = () => {};

/** Why the record actions of the page around the caller are held, or `null`. */
export function useRecordChangesHold(): RecordChangesHold {
  const store = React.useContext(RecordChangesContext);
  return React.useSyncExternalStore(store?.subscribe ?? NEVER_CHANGES, store?.hold ?? NOT_HELD, NOT_HELD);
}

/**
 * The changes that leaving a part of the page would lose, for whoever is about
 * to leave it: `droppable` says there are some, `discard` drops them.
 */
export function useDroppableRecordChanges(): { droppable: boolean; discard: () => void } {
  const store = React.useContext(RecordChangesContext);
  const droppable = React.useSyncExternalStore(
    store?.subscribe ?? NEVER_CHANGES,
    store?.droppable ?? NOTHING_TO_DROP,
    NOTHING_TO_DROP,
  );
  return { droppable, discard: store?.discard ?? DISCARD_NOTHING };
}
