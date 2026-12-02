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
 *
 * On a phone (objectstack#39086) the same entry is an icon in the phone page
 * bar's end, which opens the threads as a page over the list
 * (`./objectViewCommentsPage.tsx`, loaded only once the page opens). The page
 * is addressed by the list route's `?comments=` (empty: the threads; a
 * top-level comment's id, with `?commentsRecord=`: that thread), so Back and
 * a reload behave; the list stays mounted under it, scrolled where it was.
 * Opening it, and opening a thread from it, push an entry; its 「‹」 and ✕ pop
 * the entry the page pushed or, on one a reload or a link reached, replace
 * the URL one level up.
 */

import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CommentsButton } from '@object-ui/plugin-detail';
import type { ListEffectiveFilter } from '@object-ui/plugin-list';
import type { ConfirmationHandler } from '@object-ui/core';
import type { TranslateFn } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { useCommentsPanelOpen } from './recordCommentsPanel.js';
import { RECORD_COMMENTS_PARAM, VIEW_COMMENTS_PUSHED_STATE, VIEW_COMMENTS_RECORD_PARAM } from '../urlParams.js';
import type { ViewCommentsPageThread } from './objectViewCommentsPage.js';

const ObjectViewCommentsColumn = lazy(() =>
  import('./objectViewCommentsColumn.js').then((m) => ({ default: m.ObjectViewCommentsColumn })),
);
const ObjectViewCommentsPage = lazy(() =>
  import('./objectViewCommentsPage.js').then((m) => ({ default: m.ObjectViewCommentsPage })),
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
  /** The list's effective-filter report, wired only while the column or the phone page is open. */
  onEffectiveFilterChange: ((report: ListEffectiveFilter) => void) | undefined;
  /** The phone page bar's comments icon; `null` where the page is not offered. */
  phoneButton: ReactNode;
  /** The phone's comments page over the list; `null` while closed. */
  page: ReactNode;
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
  // The column on a desktop, the page on a phone: one entry, offered on the
  // same lists.
  const entryOffered =
    !!objectName &&
    !!dataSource &&
    !!user?.id &&
    objectDef?.enable?.feeds !== false &&
    COMMENTS_COLUMN_LAYOUTS.has(layout) &&
    typeof dataSource.queryCommentThreads === 'function';
  const offered = !phone && entryOffered;
  const pageOffered = phone && entryOffered;
  const [kept, setKept] = useCommentsPanelOpen(VIEW_COMMENTS_OPEN_KEY);
  const columnOpen = offered && kept;
  const page = useViewCommentsPageAddress(pageOffered);
  const open = columnOpen || page.open;
  // The list's scope, for the object it was reported on: forgotten on close,
  // so a column opened again reads only once the list has told it afresh.
  const [scope, setScope] = useState<{ objectName: string; report: ListEffectiveFilter } | null>(null);
  if (!open && scope !== null) setScope(null);
  const report = (next: ListEffectiveFilter) => {
    if (objectName) setScope({ objectName, report: next });
  };

  const button = offered ? (
    <CommentsButton count={null} pressed={columnOpen} onPressedChange={setKept} />
  ) : null;
  const column = columnOpen && dataSource && objectName && user ? (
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
  // The phone's icon opens the page; at touch size, as the record page's.
  const phoneButton = pageOffered ? (
    <CommentsButton
      count={null}
      pressed={page.open}
      onPressedChange={() => page.openThreads()}
      className="h-11 min-w-11 px-2 text-sm"
    />
  ) : null;
  const pageNode = page.open && dataSource && objectName && user ? (
    <Suspense fallback={null}>
      <ObjectViewCommentsPage
        dataSource={dataSource}
        objectName={objectName}
        objectDef={objectDef}
        objects={objects}
        scope={scope && scope.objectName === objectName ? scope.report : null}
        currentUser={{ id: String(user.id), name: user.name || String(user.id), avatar: user.image || undefined }}
        confirmHandler={confirmHandler}
        t={t}
        threadId={page.threadId}
        threadRecordId={page.threadRecordId}
        onOpenThread={page.openThread}
        onBack={page.back}
        onClose={page.close}
        onOpenRecord={onOpenRecord}
      />
    </Suspense>
  ) : null;
  return { button, column, onEffectiveFilterChange: open ? report : undefined, phoneButton, page: pageNode };
}

/**
 * The phone page's address on the list route: whether it is open, the thread
 * it shows, and the moves between the list, the threads and a thread.
 */
function useViewCommentsPageAddress(offered: boolean) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const param = offered ? searchParams.get(RECORD_COMMENTS_PARAM) : null;
  const open = param !== null;
  const threadId = param ? param : null;
  const threadRecordId = threadId ? searchParams.get(VIEW_COMMENTS_RECORD_PARAM) || null : null;
  const pushed = !!(location.state as Record<string, unknown> | null)?.[VIEW_COMMENTS_PUSHED_STATE];
  const keptState = () => (location.state && typeof location.state === 'object' ? (location.state as object) : {});
  const push = (thread: ViewCommentsPageThread | null) => {
    const sp = new URLSearchParams(location.search);
    sp.set(RECORD_COMMENTS_PARAM, thread?.id ?? '');
    if (thread) sp.set(VIEW_COMMENTS_RECORD_PARAM, thread.recordId);
    else sp.delete(VIEW_COMMENTS_RECORD_PARAM);
    setSearchParams(sp, { state: { ...keptState(), [VIEW_COMMENTS_PUSHED_STATE]: true } });
  };
  // One level up: pop the entry this page pushed, else replace the URL.
  const up = (to: 'threads' | 'list') => {
    if (pushed) {
      navigate(-1);
      return;
    }
    const sp = new URLSearchParams(location.search);
    if (to === 'threads') sp.set(RECORD_COMMENTS_PARAM, '');
    else sp.delete(RECORD_COMMENTS_PARAM);
    sp.delete(VIEW_COMMENTS_RECORD_PARAM);
    setSearchParams(sp, { replace: true, state: location.state });
  };
  // Closed, the focus goes back to the comments icon that opened the page.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) {
      document.querySelector<HTMLElement>('[data-testid="phone-page-bar-end"] [data-comments-button]')?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);
  return {
    open,
    threadId,
    threadRecordId,
    openThreads: () => push(null),
    openThread: (thread: ViewCommentsPageThread) => push(thread),
    back: () => up('threads'),
    close: () => up('list'),
  };
}
