// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { askedByAWrite } from '@objectstack/core';
import { validationFailure } from '@objectstack/types';
import { TASK_DONE_STATUS } from './sys-task.object.js';

/**
 * The platform-owned columns of `sys_task` and `sys_note`, kept by
 * before-write hooks that `PlatformObjectsPlugin` installs on the engine.
 *
 *  - `sys_task.completed_at` — when the task became done: written when
 *    `status` becomes `done`, cleared when `status` leaves `done`.
 *  - `sys_note.heading` — what a list shows: the title, or the body's first
 *    line when the title is empty.
 *
 * ## Why a hook, and why the value is ASSIGNED over the writer's
 *
 * Both columns are `readonly`. On an update the engine strips a non-system
 * caller's write to such a column, but only while the value is still the
 * caller's own (`stripReadonlyFields`): a value a before-hook assigned is the
 * platform's and survives. On an insert the engine's static-`readonly` strip
 * leaves a `sys_*` object to its own guards, so these hooks ARE the guard on a
 * create: they assign the platform's value over whatever the client sent.
 *
 * `ctx.input` is an envelope: the record is `ctx.input.data` (`{ data }` on
 * `beforeInsert`, `{ id, data }` on `beforeUpdate`), and `ctx.previous` is the
 * engine's pre-update snapshot on an update by id.
 */

/** The task's completion stamp for one row being written. Mutates `data` in place. */
export function stampTaskCompletion(
  event: 'beforeInsert' | 'beforeUpdate',
  data: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
  now: () => string = () => new Date().toISOString(),
): void {
  if (event === 'beforeInsert') {
    // A new task is done only if it is created done; anything a client sent
    // for the column is replaced (an insert is not stripped on a `sys_*` object).
    data.completed_at = data.status === TASK_DONE_STATUS ? now() : null;
    return;
  }
  // An update that does not write `status` leaves the stamp alone: an edit of a
  // done task's title is not a reopen, and a caller's own `completed_at` is
  // stripped by the engine as a read-only write.
  if (!Object.prototype.hasOwnProperty.call(data, 'status')) return;
  if (data.status === TASK_DONE_STATUS) {
    // Into done. A task already done keeps the time it was first completed (a
    // caller's own value for the column is stripped as a read-only write); a
    // predicate update has no snapshot to ask, so it stamps the time of this write.
    if (previous?.status === TASK_DONE_STATUS) return;
    data.completed_at = now();
    return;
  }
  // Out of done (or a write of any other status): a task that is not done has
  // no completion time.
  data.completed_at = null;
}

/** Longest heading kept — the column's own `maxLength`. */
const HEADING_MAX_LENGTH = 255;

const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
};

/**
 * The first line of a rich-text body, as plain text: block boundaries become
 * line breaks, markup is dropped, and a leading Markdown marker (heading,
 * bullet, quote) is not part of the line. `null` when the body has no text.
 */
export function firstLineOf(body: unknown): string | null {
  if (typeof body !== 'string' || body.length === 0) return null;
  const text = body
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|h[1-6]|li|blockquote|pre|tr)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/g, (entity) => ENTITIES[entity] ?? entity);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*)/, '').trim();
    if (line.length > 0) return [...line].slice(0, HEADING_MAX_LENGTH).join('');
  }
  return null;
}

function nonEmptyTitle(title: unknown): string | null {
  if (typeof title !== 'string') return null;
  const trimmed = title.trim();
  return trimmed.length > 0 ? [...trimmed].slice(0, HEADING_MAX_LENGTH).join('') : null;
}

/** The note's heading for one row being written. Mutates `data` in place. */
export function stampNoteHeading(
  event: 'beforeInsert' | 'beforeUpdate',
  data: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
): void {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(data, key);
  if (event === 'beforeUpdate' && !has('title') && !has('body')) return;
  // On a predicate update there is no snapshot: a side the write leaves out is
  // unknown there, so the heading is only restamped from what the write carries.
  if (event === 'beforeUpdate' && !previous && !(has('title') && has('body'))) {
    if (has('title') && nonEmptyTitle(data.title)) data.heading = nonEmptyTitle(data.title);
    return;
  }
  const title = has('title') ? data.title : previous?.title;
  const body = has('body') ? data.body : previous?.body;
  data.heading = nonEmptyTitle(title) ?? firstLineOf(body);
}

// ── The primary record (`object_name` + `record_id`) ─────────────────────

/** The two halves of the primary-record pointer, in the order a refusal names them. */
export const PRIMARY_RECORD_FIELDS = { object: 'object_name', record: 'record_id' } as const;

const PRIMARY_RECORD_LABELS: Record<string, string> = { object_name: 'Related Object', record_id: 'Related To' };

/** A pointer half as written: a non-blank string, or `null` for "none". */
function pointerHalf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  return s.length > 0 ? s : null;
}

/** The refusal of a pair with one half: `required` at the empty half. */
function halfPairRefusal(object: string, missing: string, present: string): Error {
  const message =
    `${PRIMARY_RECORD_LABELS[missing]}: ${object}.${missing} is empty while ${present} is set. ` +
    `The record a ${object === 'sys_task' ? 'task' : 'note'} is about is named by both ${PRIMARY_RECORD_FIELDS.object} ` +
    `and ${PRIMARY_RECORD_FIELDS.record}: set both, or clear both.`;
  return validationFailure(message, [{ field: missing, code: 'required', message, label: PRIMARY_RECORD_LABELS[missing] }]);
}

/**
 * The refusal of a pointer at a record the writer cannot read — or that does
 * not exist, or in an object that does not exist: the three are one answer, so
 * the refusal says nothing about a record the writer may not see.
 */
function unreadableRecordRefusal(object: string, target: string, recordId: string): Error {
  const message =
    `${PRIMARY_RECORD_LABELS.record_id}: '${recordId}' names no ${target} record you can read. ` +
    `A ${object === 'sys_task' ? 'task' : 'note'} can be put only on a record its writer can open.`;
  return validationFailure(message, [
    {
      field: PRIMARY_RECORD_FIELDS.record,
      code: 'reference_not_found',
      message,
      label: PRIMARY_RECORD_LABELS.record_id,
      value: recordId,
      constraint: { target, targetField: 'id' },
    },
  ]);
}

/**
 * Can the writer read `(target, id)`? A caller-scoped `findOne` through the
 * hook api, asked on the write's behalf (`askedByAWrite`): a read granted for
 * reading alone puts no task or note on a record. Any throw reads as "no".
 */
async function writerCanRead(ctx: any, target: string, id: string): Promise<boolean> {
  try {
    const api = ctx?.api;
    if (!api || typeof api.object !== 'function') return false;
    return !!(await askedByAWrite(async () => api.object(target).findOne({ where: { id } })));
  } catch {
    return false;
  }
}

/**
 * Keep one row's primary record, before it is written. Mutates `data` (a blank
 * half is stored as `null`) and throws the platform's `400 VALIDATION_FAILED`:
 *
 *  - both halves or neither — a row with one half is refused, the empty half
 *    named (`required`). On an update the half the write leaves out is read
 *    from the snapshot; a predicate update has none, so it writes both halves
 *    or neither.
 *  - only a record the writer can read (`reference_not_found` at
 *    `record_id`), asked with the writer's own caller-scoped read, so the
 *    target's sharing, row security and object permissions decide. Asked only
 *    when the write CHANGES the pointer: a task whose record was deleted keeps
 *    its pointer, and editing its title is not refused.
 *
 * Who may write the pair at all is who may edit the row: the object's own
 * sharing, which the engine applies before any hook runs.
 *
 * A system write (engine self-writes, seeds, imports) is not asked the read
 * question, nor is a context-less programmatic call on a bare kernel (no
 * session, so no principal to ask about; every real transport carries one).
 * A seed's first pass may write the object half alone, on an insert or on its
 * update of a row an earlier load landed, while its id half waits on a record
 * seeded later in the same load (the loader drops the column and back-fills it
 * in its second pass, or reports the row): that write is let through.
 */
export async function checkPrimaryRecord(
  object: 'sys_task' | 'sys_note',
  event: 'beforeInsert' | 'beforeUpdate',
  data: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
  ctx: any,
): Promise<void> {
  const { object: OBJ, record: REC } = PRIMARY_RECORD_FIELDS;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(data, key);
  if (event === 'beforeUpdate' && !has(OBJ) && !has(REC)) return;
  if (has(OBJ)) data[OBJ] = pointerHalf(data[OBJ]);
  if (has(REC)) data[REC] = pointerHalf(data[REC]);

  const session = recordOf(ctx?.session);
  const isSystem = session?.isSystem === true;

  let target: string | null;
  let recordId: string | null;
  if (event === 'beforeUpdate' && !previous) {
    // No snapshot: the half the write leaves out is unknown, so it is named.
    if (!has(OBJ) || !has(REC)) {
      const missing = has(OBJ) ? REC : OBJ;
      const present = has(OBJ) ? OBJ : REC;
      throw halfPairRefusal(object, missing, present);
    }
    target = data[OBJ] as string | null;
    recordId = data[REC] as string | null;
  } else {
    target = has(OBJ) ? (data[OBJ] as string | null) : pointerHalf(previous?.[OBJ]);
    recordId = has(REC) ? (data[REC] as string | null) : pointerHalf(previous?.[REC]);
  }

  if (target === null && recordId === null) return;
  if (target === null) throw halfPairRefusal(object, OBJ, REC);
  if (recordId === null) {
    // The seed loader's first pass, on its insert and on its update of a row
    // an earlier load landed: the id half is deferred (the key is absent, not
    // blank) and back-filled by its second pass, which then writes `record_id`
    // over the object half this write stores.
    const seedDeferral = isSystem && session?.skipTriggers === true && !has(REC);
    if (seedDeferral) return;
    throw halfPairRefusal(object, REC, OBJ);
  }

  if (isSystem || !session) return;
  if (event === 'beforeUpdate' && previous && pointerHalf(previous[OBJ]) === target && pointerHalf(previous[REC]) === recordId) return;
  if (!(await writerCanRead(ctx, target, recordId))) throw unreadableRecordRefusal(object, target, recordId);
}

/** The engine slice the hooks register on. */
export interface WorkHookEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: { object?: string; packageId?: string },
  ): void;
}

function rowsOf(ctx: any): Record<string, unknown>[] {
  const data = ctx?.input?.data;
  const rows = Array.isArray(data) ? data : [data];
  return rows.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object' && !Array.isArray(row));
}

// ── The assignee's notice (`task.assigned`) ──────────────────────────────

/**
 * The topic a person's in-app notice is sent under when a task is assigned
 * to them by someone else. ONE constant: every sender and the topic
 * registration read it from here.
 *
 * The string is shared with app flows that already send under it — the
 * showcase's `showcase_task_assigned_notify` flow (on its own
 * `showcase_task`) uses `task.assigned` too — so one preference row mutes
 * both: the topic is what a person mutes, not who sent it.
 */
export const TASK_ASSIGNED_NOTIFICATION_TOPIC = 'task.assigned';

/**
 * The assignee's notice in English, ids of the `messages` face: the notice's
 * title, and the texts that describe {@link TASK_ASSIGNED_NOTIFICATION_TOPIC}
 * to a person picking a topic in their notification preferences. The title
 * rides `keyedText`, so the messaging service renders it per recipient, in
 * the assignee's own language, at delivery; the English is the literal it
 * delivers whenever a key cannot be rendered.
 *
 * The entries in every shipped locale live in `@objectstack/service-messaging`'s
 * bundle (`translations/messages.ts`), which spreads these strings as its `en`
 * entries, so the two cannot drift: this package cannot depend on
 * service-messaging (which depends on it).
 *
 * Title hole: `{{task}}`, the task's title.
 */
export const TASK_ASSIGNED_NOTIFICATION_TEXT = {
  taskAssignedTitle: 'You have been assigned a task: {{task}}',
  taskAssignedTopicLabel: 'Task assigned to you',
  taskAssignedTopicDescription: 'Someone created a task for a person, or handed a task to them; the new assignee is told, unless they assigned it to themselves.',
  taskAssignedTopicTitleVariable: "The notice's title, naming the task",
  taskAssignedTopicTaskTitleVariable: "The task's title",
  taskAssignedTopicRecordIdVariable: "The task's id",
} as const;

/** The `messages.<id>` text of {@link TASK_ASSIGNED_NOTIFICATION_TEXT}, its fallback the English entry. */
function taskAssignedTopicText<Id extends keyof typeof TASK_ASSIGNED_NOTIFICATION_TEXT>(id: Id) {
  return { key: `messages.${id}` as const, fallback: TASK_ASSIGNED_NOTIFICATION_TEXT[id] };
}

/**
 * {@link TASK_ASSIGNED_NOTIFICATION_TOPIC} as the messaging service's topic
 * registry describes it, so a person finds it (and can mute it) in their
 * notification preferences: the name, the one sentence on when it fires, and
 * the payload members {@link notifyTaskAssignee} sends. `MessagingServicePlugin`
 * registers this constant beside its own topics (the Change Owner precedent);
 * that call is where its shape is checked against the registry's descriptor.
 */
export const TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR = {
  topic: TASK_ASSIGNED_NOTIFICATION_TOPIC,
  label: taskAssignedTopicText('taskAssignedTopicLabel'),
  description: taskAssignedTopicText('taskAssignedTopicDescription'),
  variables: [
    { name: 'title', description: taskAssignedTopicText('taskAssignedTopicTitleVariable') },
    { name: 'taskTitle', description: taskAssignedTopicText('taskAssignedTopicTaskTitleVariable') },
    { name: 'recordId', description: taskAssignedTopicText('taskAssignedTopicRecordIdVariable') },
  ],
} as const;

/**
 * The `messaging` service member the notice is sent through (ADR-0030's single
 * ingress), declared structurally: this package takes no dependency on
 * `@objectstack/service-messaging`.
 */
export interface TaskAssignedMessaging {
  emit(input: {
    topic: string;
    audience: string[];
    severity?: 'info';
    source?: { object: string; id: string };
    actorId?: string;
    organizationId?: string;
    payload?: Record<string, unknown>;
    keyedText?: { titleKey: string; params: Record<string, string> };
  }): Promise<unknown>;
}

/** The logger slice the notice reports a failed send to. */
export interface WorkHookLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
}

/** What {@link installWorkObjectHooks} takes beyond the engine and the package id. */
export interface WorkObjectHookOptions {
  /**
   * The `messaging` service, resolved when a notice is sent (never at install:
   * the service may register after this package starts). Absent, no notice
   * hook is installed; answering `undefined`, the notice is skipped.
   */
  getMessaging?: () => TaskAssignedMessaging | undefined;
  logger?: WorkHookLogger;
}

function idOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s.length > 0 ? s : null;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/**
 * The person to tell about one written task, or `null` for nobody: the
 * assignee, when the write gave the task one (a create with an assignee, an
 * update that changed it) and that person is not the one writing. A create
 * that names no assignee takes the field's `current_user` default — the
 * writer — so it tells nobody. An update that leaves `assignee_id` out, or
 * writes the value it already held, is not a reassignment; with no pre-image
 * to compare against, a write that names an assignee is taken as one.
 */
export function taskAssigneeToNotify(
  event: 'afterInsert' | 'afterUpdate',
  written: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
  previous: Record<string, unknown> | undefined,
  actorId: string | null,
): string | null {
  let assignee: string | null;
  if (event === 'afterInsert') {
    assignee = idOf(after?.assignee_id ?? written?.assignee_id);
  } else {
    if (!written || !Object.prototype.hasOwnProperty.call(written, 'assignee_id')) return null;
    assignee = idOf(after && Object.prototype.hasOwnProperty.call(after, 'assignee_id') ? after.assignee_id : written.assignee_id);
    if (previous && idOf(previous.assignee_id) === assignee) return null;
  }
  if (assignee === null || assignee === actorId) return null;
  return assignee;
}

/**
 * Send the assignee's notice through the messaging service: one in-app notice
 * that opens the task (`source` is the task, which the service turns into the
 * task's record link), honouring the assignee's notification preferences
 * (the service's own filter), its title in the assignee's language. Never
 * fails the write: the task is saved, and a send the deployment cannot make
 * is reported once per failure as a `warn`.
 */
async function notifyTaskAssignee(
  messaging: TaskAssignedMessaging | undefined,
  input: { taskId: string; taskTitle: string; assigneeId: string; actorId: string | null; organizationId: string | null },
  logger?: WorkHookLogger,
): Promise<void> {
  if (!messaging || typeof messaging.emit !== 'function') return;
  const { taskId, taskTitle, assigneeId, actorId, organizationId } = input;
  try {
    await messaging.emit({
      topic: TASK_ASSIGNED_NOTIFICATION_TOPIC,
      audience: [assigneeId],
      severity: 'info',
      source: { object: 'sys_task', id: taskId },
      ...(actorId ? { actorId } : {}),
      ...(organizationId ? { organizationId } : {}),
      payload: {
        title: TASK_ASSIGNED_NOTIFICATION_TEXT.taskAssignedTitle.replace('{{task}}', () => taskTitle),
        taskTitle,
        recordId: taskId,
      },
      keyedText: { titleKey: 'messages.taskAssignedTitle', params: { task: taskTitle } },
    });
  } catch (err) {
    try {
      logger?.warn('[platform-objects] the task assignee was not notified: the messaging service refused the notice', {
        taskId,
        error: (err as Error)?.message ?? String(err),
      });
    } catch {
      /* a logger fault must not fail the write */
    }
  }
}

/** One after-write context of `sys_task`, read into the notice's inputs, or `null` when nobody is told. */
function assignmentNoticeOf(event: 'afterInsert' | 'afterUpdate', ctx: any) {
  const session = recordOf(ctx?.session);
  // A replay that suppresses record-change automation (a package's seed) is
  // not someone handing work to a person.
  if (session?.skipTriggers === true || session?.skipAutomations === true) return [];
  const actorId = idOf(session?.userId);
  const previous = recordOf(ctx?.previous);
  const written = rowsOf(ctx);
  const results = Array.isArray(ctx?.result) ? ctx.result : [ctx?.result];
  const notices: Array<{ taskId: string; taskTitle: string; assigneeId: string; actorId: string | null; organizationId: string | null }> = [];
  const count = Math.max(written.length, results.length);
  for (let i = 0; i < count; i++) {
    const after = recordOf(results[i]);
    const data = written[i] ?? (event === 'afterInsert' ? after : undefined);
    const assigneeId = taskAssigneeToNotify(event, data, after, previous, actorId);
    if (!assigneeId) continue;
    const taskId = idOf(after?.id ?? (event === 'afterUpdate' ? ctx?.input?.id ?? previous?.id : data?.id));
    if (!taskId) continue;
    const title = after?.title ?? data?.title ?? previous?.title;
    notices.push({
      taskId,
      taskTitle: typeof title === 'string' ? title : '',
      assigneeId,
      actorId,
      organizationId: idOf(after?.organization_id ?? previous?.organization_id ?? session?.organizationId),
    });
  }
  return notices;
}

/**
 * Install the `sys_task` completion stamp, the `sys_note` heading and the
 * primary-record check of both ({@link checkPrimaryRecord}) on the engine,
 * under `packageId` (so an uninstall or a re-bind removes them with
 * the package's other hooks). With `getMessaging`, also the assignee's notice
 * ({@link TASK_ASSIGNED_NOTIFICATION_TOPIC}): an after-insert and an
 * after-update hook on `sys_task`.
 */
export function installWorkObjectHooks(engine: WorkHookEngine, packageId: string, options: WorkObjectHookOptions = {}): void {
  for (const event of ['beforeInsert', 'beforeUpdate'] as const) {
    engine.registerHook(
      event,
      (ctx: any) => {
        const previous = ctx?.previous && typeof ctx.previous === 'object' ? ctx.previous : undefined;
        for (const row of rowsOf(ctx)) stampTaskCompletion(event, row, previous);
      },
      { object: 'sys_task', packageId },
    );
    engine.registerHook(
      event,
      (ctx: any) => {
        const previous = ctx?.previous && typeof ctx.previous === 'object' ? ctx.previous : undefined;
        for (const row of rowsOf(ctx)) stampNoteHeading(event, row, previous);
      },
      { object: 'sys_note', packageId },
    );
  }
  for (const object of ['sys_task', 'sys_note'] as const) {
    for (const event of ['beforeInsert', 'beforeUpdate'] as const) {
      engine.registerHook(
        event,
        async (ctx: any) => {
          const previous = ctx?.previous && typeof ctx.previous === 'object' ? ctx.previous : undefined;
          for (const row of rowsOf(ctx)) await checkPrimaryRecord(object, event, row, previous, ctx);
        },
        { object, packageId },
      );
    }
  }
  const { getMessaging, logger } = options;
  if (typeof getMessaging !== 'function') return;
  for (const event of ['afterInsert', 'afterUpdate'] as const) {
    engine.registerHook(
      event,
      async (ctx: any) => {
        const notices = assignmentNoticeOf(event, ctx);
        if (notices.length === 0) return;
        let messaging: TaskAssignedMessaging | undefined;
        try {
          messaging = getMessaging();
        } catch {
          messaging = undefined;
        }
        for (const notice of notices) await notifyTaskAssignee(messaging, notice, logger);
      },
      { object: 'sys_task', packageId },
    );
  }
}
