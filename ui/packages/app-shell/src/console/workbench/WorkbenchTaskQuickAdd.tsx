// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The 「My tasks」 column's quick-add: a title, an optional due time and an
 * assignee (the signed-in person unless changed), written as one `sys_task`
 * through the console's data adapter — the same `create` the record form uses,
 * so the object's validation, defaults (`status`) and sharing apply unchanged.
 *
 * A successful write declares the change on the data-invalidation bus
 * (`notifyDataChanged`), which is what re-reads the column in place; the form
 * clears and keeps focus for the next title. A task given to someone else does
 * not belong in this person's list, so the form says where it went instead of
 * leaving the person to wonder why it did not appear. A refused write keeps
 * what was typed and shows the server's words.
 *
 * The column mounts this only for a caller who may create `sys_task`.
 *
 * @module
 */

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Input } from '@object-ui/components';
import { getLazyFieldWidget } from '@object-ui/fields';
import { extractWriteErrorMessage, notifyDataChanged, serverFaultMessage } from '@object-ui/react';
import { useAdapter } from '../../providers/AdapterProvider.js';
import type { TFn } from '../home/HomeRail.js';

/** The object the quick-add writes; the column reads the same one. */
const TASK_OBJECT = 'sys_task';

/** The `title` field's declared `maxLength` on `sys_task`. */
const TASK_TITLE_MAX = 255;

/** The person picker and the date-time picker the record form draws (lazy until drawn). */
const UserWidget = getLazyFieldWidget('user');
const DateTimeWidget = getLazyFieldWidget('datetime');

/** What the quick-add sends: the task's own field names. */
export interface WorkbenchTaskDraft {
  title: string;
  assignee_id: string;
  due_at?: string;
}

/** The record to create from what was typed, or null when there is nothing to create. */
export function workbenchTaskDraft(input: {
  title: string;
  assigneeId: string | null | undefined;
  dueAt: string | null | undefined;
}): WorkbenchTaskDraft | null {
  const title = input.title.trim();
  if (!title || !input.assigneeId) return null;
  return {
    title,
    assignee_id: input.assigneeId,
    ...(input.dueAt ? { due_at: input.dueAt } : {}),
  };
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'added'; elsewhere: boolean }
  | { kind: 'failed'; message: string };

const pickerFallback = <div className="h-9 animate-pulse rounded-md bg-muted" aria-hidden="true" />;

export function WorkbenchTaskQuickAdd({ userId, t }: { userId: string; t: TFn }) {
  const dataSource = useAdapter() as {
    create?: (object: string, data: Record<string, unknown>) => Promise<unknown>;
  } | null;
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [dueAt, setDueAt] = useState<string | null>(null);
  const [assigneeId, setAssigneeId] = useState<string>(userId);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const titleRef = useRef<HTMLInputElement>(null);

  // The signed-in person can change under a mounted home (sign-in as another
  // user); an untouched assignee follows them.
  useEffect(() => setAssigneeId(userId), [userId]);

  const assigneeField = useMemo(
    () => ({
      name: 'assignee_id',
      type: 'user',
      label: t('workbench.tasks.quickAdd.assignee', { defaultValue: 'Assignee' }),
    }),
    [t],
  );
  const dueField = useMemo(
    () => ({
      name: 'due_at',
      type: 'datetime',
      label: t('workbench.tasks.quickAdd.due', { defaultValue: 'Due' }),
    }),
    [t],
  );

  const draft = workbenchTaskDraft({ title, assigneeId, dueAt });
  const saving = phase.kind === 'saving';

  const close = () => {
    setOpen(false);
    setTitle('');
    setDueAt(null);
    setAssigneeId(userId);
    setPhase({ kind: 'idle' });
  };

  const submit = async () => {
    if (!draft || saving || typeof dataSource?.create !== 'function') return;
    setPhase({ kind: 'saving' });
    try {
      const created = (await dataSource.create(TASK_OBJECT, { ...draft })) as { id?: unknown } | null;
      const id = created && (typeof created.id === 'string' || typeof created.id === 'number')
        ? String(created.id)
        : undefined;
      notifyDataChanged({ objectName: TASK_OBJECT, ...(id ? { recordId: id } : {}) });
      setTitle('');
      setDueAt(null);
      setPhase({ kind: 'added', elsewhere: draft.assignee_id !== userId });
      titleRef.current?.focus();
    } catch (err) {
      setPhase({
        kind: 'failed',
        message:
          serverFaultMessage(err, t) ??
          extractWriteErrorMessage(err) ??
          t('workbench.tasks.quickAdd.failed', { defaultValue: 'The task could not be added.' }),
      });
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="workbench-task-quick-add-open"
        className="flex h-10 w-full items-center gap-2 border-t px-3 text-start text-xs text-primary transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none max-sm:min-h-11"
      >
        <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {t('workbench.tasks.quickAdd.open', { defaultValue: 'Add a task' })}
        </span>
      </button>
    );
  }

  return (
    <form
      data-testid="workbench-task-quick-add"
      className="grid gap-2 border-t px-3 py-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !saving) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <Input
        ref={titleRef}
        autoFocus
        value={title}
        maxLength={TASK_TITLE_MAX}
        disabled={saving}
        onChange={(e) => {
          setTitle(e.target.value);
          if (phase.kind !== 'saving') setPhase({ kind: 'idle' });
        }}
        placeholder={t('workbench.tasks.quickAdd.titlePlaceholder', { defaultValue: 'What needs doing?' })}
        aria-label={t('workbench.tasks.quickAdd.titleLabel', { defaultValue: 'Task title' })}
        data-testid="workbench-task-quick-add-title"
        className="h-9 text-sm"
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid min-w-0 gap-1" data-testid="workbench-task-quick-add-due">
          <span className="text-xs text-muted-foreground">{dueField.label}</span>
          <Suspense fallback={pickerFallback}>
            <DateTimeWidget
              id="workbench_task_due_at"
              value={dueAt ?? undefined}
              onChange={(v: unknown) => setDueAt(typeof v === 'string' && v !== '' ? v : null)}
              field={dueField}
              disabled={saving}
            />
          </Suspense>
        </div>
        <div className="grid min-w-0 gap-1" data-testid="workbench-task-quick-add-assignee">
          <span className="text-xs text-muted-foreground">{assigneeField.label}</span>
          <Suspense fallback={pickerFallback}>
            <UserWidget
              id="workbench_task_assignee_id"
              value={assigneeId}
              onChange={(v: unknown) =>
                setAssigneeId(typeof v === 'string' || typeof v === 'number' ? String(v) : '')
              }
              field={assigneeField}
              disabled={saving}
            />
          </Suspense>
        </div>
      </div>
      {phase.kind === 'failed' && (
        <p role="alert" className="text-xs text-destructive" data-testid="workbench-task-quick-add-error">
          {phase.message}
        </p>
      )}
      {phase.kind === 'added' && (
        <p role="status" className="text-xs text-muted-foreground" data-testid="workbench-task-quick-add-added">
          {phase.elsewhere
            ? t('workbench.tasks.quickAdd.addedElsewhere', {
                defaultValue: 'Task added. It is assigned to someone else, so it is not listed here.',
              })
            : t('workbench.tasks.quickAdd.added', { defaultValue: 'Task added.' })}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={close}
          disabled={saving}
          data-testid="workbench-task-quick-add-cancel"
        >
          {t('common.cancel', { defaultValue: 'Cancel' })}
        </Button>
        <Button type="submit" size="sm" disabled={!draft || saving} data-testid="workbench-task-quick-add-submit">
          {t('workbench.tasks.quickAdd.submit', { defaultValue: 'Add task' })}
        </Button>
      </div>
    </form>
  );
}
