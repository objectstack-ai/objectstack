// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's 「My tasks」 card, the block `workbench:tasks`: the card
 * 「Awaiting approval」 and 「Notifications」 are (`WorkColumn`). The default home
 * page does not name it; an override of the page may (objectstack#46560).
 *
 * It lists the open tasks assigned to the person — the platform's `sys_task`,
 * read with the filter of its `assigned_to_me` list view (assignee = me, status
 * not done) — those with a due time first, soonest first, an overdue one's time
 * in red. Its pill is the total the read answers, not the rows on show; a row
 * opens the task record, and 「View all」 opens the `assigned_to_me` list, both
 * in the app the home is open in.
 *
 * "Nothing assigned" is said only once the read has answered; before that the
 * column says it is loading, and a failed read says so (`ColumnBody`). A caller
 * who may not read `sys_task` is asked nothing: the column keeps the one line
 * that opens the list, and claims no count. A write to `sys_task` anywhere in
 * the console re-reads the column in place (`useDataInvalidation`).
 *
 * A caller who may also create `sys_task` gets the quick-add row under the
 * list (`WorkbenchTaskQuickAdd`), and an empty list invites them to use it
 * rather than only reporting that nothing is there.
 *
 * @module
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, SquareCheck } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import { cn } from '@object-ui/components';
import { resolveAffordance } from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { useDataInvalidation } from '@object-ui/react';
import { useAdapter } from '../../providers/AdapterProvider.js';
import { useHeldAnswer } from '../../hooks/useHeldAnswer.js';
import type { HomeInboxStatus } from '../../hooks/useHomeInbox.js';
import { timeAgo } from '../../utils/relativeTime.js';
import { ColumnBody, MY_WORK_ROWS, WorkColumn, type TFn } from '../home/HomeRail.js';
import { WorkbenchTaskQuickAdd } from './WorkbenchTaskQuickAdd.js';

/** The object the column reads. */
export const WORKBENCH_TASK_OBJECT = 'sys_task';

/** The `sys_task` status that means done — the `assigned_to_me` view leaves it out. */
const TASK_DONE_STATUS = 'done';

/**
 * Rows one read asks for — the `assigned_to_me` view's page size. The column
 * orders them itself, so a task with no due time cannot crowd out a dated one
 * on a driver that sorts empty values first.
 */
const TASK_READ_LIMIT = 50;

/** The tasks list the column opens: open tasks assigned to the person. */
export function workbenchTasksPath(appSegment: string): string {
  return `/apps/${encodeURIComponent(appSegment)}/sys_task/view/assigned_to_me`;
}

/** One task's record page, in the app the home is open in. */
export function workbenchTaskRecordPath(appSegment: string, taskId: string): string {
  return `/apps/${encodeURIComponent(appSegment)}/sys_task/record/${encodeURIComponent(taskId)}`;
}

export interface WorkbenchTaskRow {
  id: string;
  title: string;
  /** The due time as the server sent it (ISO), absent when the task has none. */
  dueAt?: string;
}

export interface WorkbenchTasksReading {
  rows: WorkbenchTaskRow[];
  /** How many open tasks are assigned to the person — the read's total. */
  total: number;
  status: HomeInboxStatus;
  /** Whether the caller may read `sys_task`; unknown (not loaded) reads true. */
  readable: boolean;
  /** Whether the caller may create `sys_task`, read the same way as `readable`. */
  creatable: boolean;
  /** The signed-in person's id, absent until the session is known. */
  userId?: string;
}

function dueMs(row: WorkbenchTaskRow): number {
  const ms = row.dueAt ? new Date(row.dueAt).getTime() : NaN;
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

/** Tasks with a due time first, soonest (most overdue) first; the rest after, in read order. */
export function orderWorkbenchTasks(rows: WorkbenchTaskRow[]): WorkbenchTaskRow[] {
  return rows
    .map((row, index) => ({ row, index, due: dueMs(row) }))
    .sort((a, b) => (a.due === b.due ? a.index - b.index : a.due < b.due ? -1 : 1))
    .map((entry) => entry.row);
}

/** True when the task's due time has passed. */
export function isWorkbenchTaskOverdue(row: WorkbenchTaskRow, now: number = Date.now()): boolean {
  const due = dueMs(row);
  return Number.isFinite(due) && due < now;
}

function toTaskRow(raw: unknown): WorkbenchTaskRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = r.id ?? r._id;
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  const title = typeof r.title === 'string' ? r.title : '';
  const dueAt = typeof r.due_at === 'string' && r.due_at !== '' ? r.due_at : undefined;
  return { id: String(id), title, ...(dueAt ? { dueAt } : {}) };
}

type TasksAnswer = Pick<WorkbenchTasksReading, 'rows' | 'total' | 'status'>;

const NOT_ANSWERED: TasksAnswer = { rows: [], total: 0, status: 'loading' };

/**
 * The open tasks assigned to the signed-in person. Re-reads when `sys_task`
 * changes through the console; a re-read that fails keeps the rows it had and
 * reports `error`, so the column can say it is showing a stale answer.
 *
 * The workbench home reads it once and hands the reading to the column, the
 * ask slot and the greeting, so the page asks `sys_task` once. A reader handed
 * a reading calls this with `read: false`: the hook still runs (hooks run in
 * one order), but asks the server nothing.
 */
export function useWorkbenchTasks({ read = true }: { read?: boolean } = {}): WorkbenchTasksReading {
  const dataSource = useAdapter() as {
    find?: (object: string, params: Record<string, unknown>) => Promise<{ data?: unknown[]; total?: number }>;
  } | null;
  const { user } = useAuth();
  const userId = user?.id;
  const perms = usePermissions();
  const readable = !perms.isLoaded || perms.can(WORKBENCH_TASK_OBJECT, 'read');
  // The quick-add reads its row of the affordance-to-grant map, asked of
  // `sys_task`; before the grants load it reads open, as `readable` does.
  const creatable = resolveAffordance('workbenchTaskQuickAdd', {
    objectName: WORKBENCH_TASK_OBJECT,
    perms: perms.isLoaded ? perms : null,
  }).allowed;
  const changed = useDataInvalidation(WORKBENCH_TASK_OBJECT);
  // `loading` until the first answer; a re-read keeps the last answer on show
  // and its status until it settles. A return to the home is a re-read too: it
  // starts from the answer the last visit drew (objectstack#46560).
  const heldAnswer = useHeldAnswer<TasksAnswer>('workbench-tasks');
  const heldRef = useRef(heldAnswer);
  heldRef.current = heldAnswer;
  const [state, setState] = useState<TasksAnswer>(() => (read ? heldAnswer.get() : undefined) ?? NOT_ANSWERED);

  useEffect(() => {
    if (!read || !readable || !userId || typeof dataSource?.find !== 'function') return;
    let live = true;
    Promise.resolve(
      dataSource.find(WORKBENCH_TASK_OBJECT, {
        $filter: [
          { field: 'assignee_id', operator: 'equals', value: userId },
          { field: 'status', operator: 'not_equals', value: TASK_DONE_STATUS },
        ],
        $orderby: { due_at: 'asc' },
        $top: TASK_READ_LIMIT,
      }),
    ).then(
      (res) => {
        if (!live) return;
        const data = Array.isArray(res?.data) ? res.data : [];
        const rows = orderWorkbenchTasks(
          data.map(toTaskRow).filter((r): r is WorkbenchTaskRow => r !== null),
        );
        const total = typeof res?.total === 'number' && res.total >= rows.length ? res.total : rows.length;
        const answer: TasksAnswer = { rows, total, status: 'ready' };
        heldRef.current.set(answer);
        setState(answer);
      },
      () => {
        if (!live) return;
        setState((prev) => ({ ...prev, status: 'error' }));
      },
    );
    return () => {
      live = false;
    };
  }, [read, dataSource, userId, readable, changed]);

  return { ...state, readable, creatable, ...(userId ? { userId } : {}) };
}

/** One task row: the WorkRow shape, with the due time in red once it has passed. */
function TaskRow({
  row,
  displayLocale,
  onOpen,
  t,
}: {
  row: WorkbenchTaskRow;
  displayLocale: string;
  onOpen: () => void;
  t: TFn;
}) {
  const overdue = isWorkbenchTaskOverdue(row);
  const due = timeAgo(row.dueAt, displayLocale);
  return (
    <li className="h-10 border-t max-sm:h-auto">
      <button
        type="button"
        onClick={onOpen}
        data-testid="workbench-task-row"
        data-overdue={overdue ? 'true' : undefined}
        className="flex h-full w-full items-center gap-2.5 px-3 text-start text-sm transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none max-sm:min-h-11"
      >
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400">
          <SquareCheck className="h-3.5 w-3.5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate">
          {row.title || t('workbench.tasks.untitled', { defaultValue: 'Untitled task' })}
        </span>
        {due && (
          <span
            data-testid="workbench-task-due"
            className={cn(
              'shrink-0 text-xs',
              overdue ? 'font-medium text-destructive' : 'text-muted-foreground',
            )}
          >
            {overdue
              ? t('workbench.tasks.overdue', { when: due, defaultValue: 'Overdue · {{when}}' })
              : due}
          </span>
        )}
      </button>
    </li>
  );
}

/**
 * The column. `tasks` is the reading of a page that already asked
 * (`WorkbenchHomePage`, which also feeds the greeting and the ask slot); with
 * none the column reads for itself.
 */
export function WorkbenchTaskColumn({
  appSegment,
  tasks: given,
}: {
  appSegment: string;
  tasks?: WorkbenchTasksReading;
}) {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const displayLocale = useDisplayLocale();
  const own = useWorkbenchTasks({ read: !given });
  const tasks = given ?? own;
  const openTasks = () => navigate(workbenchTasksPath(appSegment));
  const canQuickAdd = tasks.readable && tasks.creatable && !!tasks.userId;
  return (
    <div data-workbench-slot="tasks" className="min-w-0">
      <WorkColumn
        title={t('workbench.tasks.title', { defaultValue: 'My tasks' })}
        count={tasks.readable ? tasks.total : 0}
        onViewAll={openTasks}
        t={t}
        testId="workbench-tasks"
      >
        {tasks.readable ? (
          <>
            <ColumnBody
              rows={tasks.rows.slice(0, MY_WORK_ROWS).map((row) => (
                <TaskRow
                  key={row.id}
                  row={row}
                  displayLocale={displayLocale}
                  onOpen={() => navigate(workbenchTaskRecordPath(appSegment, row.id))}
                  t={t}
                />
              ))}
              total={tasks.total}
              status={tasks.status}
              empty={
                canQuickAdd
                  ? t('workbench.tasks.emptyInvite', {
                      defaultValue: 'Nothing on your list yet. Add your first task below.',
                    })
                  : t('workbench.tasks.empty', { defaultValue: 'No tasks assigned to you yet' })
              }
              t={t}
              testId="workbench-tasks-notice"
            />
            {canQuickAdd && tasks.userId && <WorkbenchTaskQuickAdd userId={tasks.userId} t={t} />}
          </>
        ) : (
          <button
            type="button"
            onClick={openTasks}
            data-testid="workbench-tasks-open"
            className="flex h-10 w-full items-center gap-2 border-t px-3 text-start text-xs text-muted-foreground transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none max-sm:min-h-11"
          >
            <span className="min-w-0 flex-1 truncate">
              {t('workbench.tasks.open', { defaultValue: 'Open the tasks assigned to you' })}
            </span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
          </button>
        )}
      </WorkColumn>
    </div>
  );
}
