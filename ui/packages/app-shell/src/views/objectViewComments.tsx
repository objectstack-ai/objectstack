// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The list page's comments entry (objectstack#39085): the comments icon in
 * the header's button group, and the 380px column it opens at the page's
 * right, which narrows the list (`./objectViewCommentsColumn.tsx`, loaded
 * only once the column opens).
 *
 * Offered on a grid or a board of an object whose discussion is on
 * (`enable.feeds` not `false`), on a desktop, where the data source reads the
 * threads of a list (`queryCommentThreads`). Open or closed is a preference
 * kept in this browser. While open, the list reports its effective filter
 * (`onEffectiveFilterChange`) and the column reads the threads in that scope;
 * closed, the list builds nothing for it and nothing is read.
 */

import { lazy, Suspense, useState, type ReactNode } from 'react';
import { CommentsButton } from '@object-ui/plugin-detail';
import type { ListEffectiveFilter } from '@object-ui/plugin-list';
import type { ConfirmationHandler } from '@object-ui/core';
import type { TranslateFn } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { useCommentsPanelOpen } from './recordCommentsPanel.js';

const ObjectViewCommentsColumn = lazy(() =>
  import('./objectViewCommentsColumn.js').then((m) => ({ default: m.ObjectViewCommentsColumn })),
);

/** Where the list page keeps its comments column open or closed. */
export const VIEW_COMMENTS_OPEN_KEY = 'os:list-comments-column';

/** The layouts the column is offered on: a grid and a board. */
const COMMENTS_COLUMN_LAYOUTS: ReadonlySet<string> = new Set(['grid', 'kanban']);

export interface ObjectViewCommentsInput {
  dataSource: DataSource | null | undefined;
  objectName: string | undefined;
  objectDef: { name?: string; icon?: string; color?: string; enable?: { feeds?: boolean } } | null | undefined;
  objects: readonly unknown[] | undefined;
  /** The layout the list draws now (the reader's unsaved layout first). */
  layout: string;
  phone: boolean;
  user: { id: string; name?: string | null; image?: string | null } | null | undefined;
  confirmHandler: ConfirmationHandler;
  t: TranslateFn;
  /** Opens a record the way a row click opens it. */
  onOpenRecord: (recordId: string) => void;
}

export interface ObjectViewComments {
  /** The header's comments icon; `null` where the column is not offered. */
  button: ReactNode;
  /** The column, for the page's content row; `null` while closed. */
  column: ReactNode;
  /** The list's effective-filter report, wired only while the column is open. */
  onEffectiveFilterChange: ((report: ListEffectiveFilter) => void) | undefined;
}

export function useObjectViewComments({
  dataSource,
  objectName,
  objectDef,
  objects,
  layout,
  phone,
  user,
  confirmHandler,
  t,
  onOpenRecord,
}: ObjectViewCommentsInput): ObjectViewComments {
  const offered =
    !phone &&
    !!objectName &&
    !!dataSource &&
    !!user?.id &&
    objectDef?.enable?.feeds !== false &&
    COMMENTS_COLUMN_LAYOUTS.has(layout) &&
    typeof dataSource.queryCommentThreads === 'function';
  const [kept, setKept] = useCommentsPanelOpen(VIEW_COMMENTS_OPEN_KEY);
  const open = offered && kept;
  // The list's scope, for the object it was reported on: forgotten on close,
  // so a column opened again reads only once the list has told it afresh.
  const [scope, setScope] = useState<{ objectName: string; report: ListEffectiveFilter } | null>(null);
  if (!open && scope !== null) setScope(null);
  const report = (next: ListEffectiveFilter) => {
    if (objectName) setScope({ objectName, report: next });
  };

  const button = offered ? (
    <CommentsButton count={null} pressed={open} onPressedChange={setKept} />
  ) : null;
  const column = open && dataSource && objectName && user ? (
    <Suspense fallback={null}>
      <ObjectViewCommentsColumn
        dataSource={dataSource}
        objectName={objectName}
        objectDef={objectDef}
        objects={objects}
        scope={scope && scope.objectName === objectName ? scope.report : null}
        currentUser={{ id: String(user.id), name: user.name || String(user.id), avatar: user.image || undefined }}
        confirmHandler={confirmHandler}
        t={t}
        onClose={() => setKept(false)}
        onOpenRecord={onOpenRecord}
      />
    </Suspense>
  ) : null;
  return { button, column, onEffectiveFilterChange: open ? report : undefined };
}
