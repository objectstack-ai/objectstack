// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/** The `status` value that means the task is finished — the completion stamp's trigger. */
export const TASK_DONE_STATUS = 'done';

/**
 * sys_task — a task, built into the platform, optionally about one record.
 *
 * Every environment carries it, whichever application is installed, so an app
 * puts tasks in its menu with a `type: 'object'` navigation entry naming
 * `sys_task` instead of declaring its own task object:
 * `{ type: 'object', objectName: 'sys_task', requiresObject: 'sys_task' }`.
 * The entry needs `requiresObject` — `defineStack` refuses a menu entry for an
 * object the stack does not declare unless the entry says the object comes
 * from elsewhere. It is an ordinary
 * customizable object: an organization adds fields and views to it, and
 * comments and attachments work on it as on any record (`enable.files` is on;
 * the comment feed is on by default).
 *
 * ## Fields — deliberately few
 *
 * Title, description, status, due time, assignee, the completion time the
 * platform writes, and the one optional record the task is about. No priority,
 * recurrence or subtasks: an application that needs one adds the field.
 *
 * ## The primary record
 *
 * `object_name` + `record_id` name the ONE record a task is about (an account,
 * an opportunity), or neither does: a task may be about nothing. It is the
 * pointer pair (`referenceVia: 'object_name'`) the platform's other record
 * pointers use, so a seed resolves `record_id` against the object its sibling
 * names, and a list draws the record, or "unavailable" once it is deleted.
 * There is no multi-attach and no link table: one task, at most one record.
 * The pair is written by whoever can edit the task, and kept by the hook in
 * `work/hooks.ts`: both halves or neither, and only a record the writer can
 * read. Deleting the record leaves the pointer as it is. The pointer grants
 * nothing on the record it names; it is what lets that record's readers read
 * the task.
 *
 * ## Who sees a task
 *
 * The object's own sharing, and the primary record:
 *
 *  - `sharingModel: 'private'` over `owner_id` — the creator. The security
 *    plugin stamps an empty `owner_id` with the creating user on insert, so the
 *    creator is the owner unless an owner transfer says otherwise. A `sys_*`
 *    object is never given the injected ownership column, so it is declared
 *    here, in the injected column's shape.
 *  - the assignee, through the `sys_task_assignee` sharing rule this package
 *    declares beside the object (`work/sharing-rules.ts`): a `field` recipient
 *    naming `assignee_id`, so the share follows the assignee when it changes.
 *
 *  - whoever may read the primary record reads the task, and does not edit it
 *    (ADR-0139 D7; `PRIMARY_RECORD_READ_OBJECTS` in `@objectstack/core`). A
 *    task about no record stays with the two above.
 *
 * Where an organization keeps people who only view a record from downloading
 * its files, a reader downloads the task's files when they may edit the task
 * or the record it names (`mayDownloadFilesOf` in
 * `@objectstack/service-storage`).
 *
 * Anyone else reads a task only through the existing sharing and permission-set
 * machinery (a manual share, an organization's own sharing rule, a set with
 * view-all on the object).
 *
 * ## When the owner or assignee leaves
 *
 * A task is work, not platform infrastructure, so it declares no `managedBy`,
 * and that is what the offboarding hand-over reads (`@objectstack/core`'s
 * `user-assigned-work.ts`): a banned user's tasks are counted by `owner_id`
 * and by `assignee_id`, and handed to the person an administrator names, each
 * row an ordinary update under the administrator's context. The primary-record
 * pointer moves with the task as it is: that write changes neither half, so
 * the read check is not asked again, and a pointer the new holder cannot read
 * stays and grants nothing on the record it names. Declaring a `managedBy`
 * here would take tasks out of the hand-over.
 *
 * ## The completion stamp
 *
 * `completed_at` is read-only and the platform's: `PlatformObjectsPlugin`
 * installs the hook (`work/hooks.ts`) that writes it when `status` becomes
 * `done` and clears it when `status` leaves `done`.
 */
export const SysTask = ObjectSchema.create({
  name: 'sys_task',
  label: 'Task',
  pluralLabel: 'Tasks',
  icon: 'square-check',
  color: 'blue',
  description: 'Things to do, with an assignee and a due time.',
  nameField: 'title',
  highlightFields: ['status', 'due_at', 'assignee_id', 'completed_at'],
  sharingModel: 'private',

  // objectstack#40888 (ruling 7662341675) — the first declared list view is
  // the object's default list (no view here can carry `isDefault`): the Tasks
  // list opens on it, and a record page's Tasks tab orders its rows by its
  // sort, the soonest due first, completed tasks included.
  listViews: {
    by_due_date: {
      type: 'grid',
      name: 'by_due_date',
      label: 'By Due Date',
      data: { provider: 'object', object: 'sys_task' },
      columns: ['title', 'status', 'due_at', 'assignee_id'],
      sort: [{ field: 'due_at', order: 'asc' }],
      pagination: { pageSize: 50 },
      emptyState: { title: 'No tasks yet', message: 'Tasks you can see appear here, the soonest due first.' },
    },
    assigned_to_me: {
      type: 'grid',
      name: 'assigned_to_me',
      label: 'Assigned to Me',
      data: { provider: 'object', object: 'sys_task' },
      columns: ['title', 'status', 'due_at', 'owner_id'],
      filter: [
        { field: 'assignee_id', operator: 'equals', value: '{current_user_id}' },
        { field: 'status', operator: 'not_equals', value: TASK_DONE_STATUS },
      ],
      sort: [{ field: 'due_at', order: 'asc' }],
      pagination: { pageSize: 50 },
      emptyState: { title: 'Nothing assigned to you', message: 'Open tasks assigned to you appear here.' },
    },
    created_by_me: {
      type: 'grid',
      name: 'created_by_me',
      label: 'Created by Me',
      data: { provider: 'object', object: 'sys_task' },
      columns: ['title', 'status', 'due_at', 'assignee_id'],
      filter: [{ field: 'created_by', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: { title: 'No tasks yet', message: 'Tasks you create appear here.' },
    },
    all: {
      type: 'kanban',
      name: 'all',
      label: 'All Tasks',
      data: { provider: 'object', object: 'sys_task' },
      columns: ['title', 'due_at', 'assignee_id'],
      kanban: {
        groupByField: 'status',
        columns: ['title', 'due_at', 'assignee_id'],
      },
    },
  },

  fields: {
    title: Field.text({
      label: 'Title',
      required: true,
      maxLength: 255,
      searchable: true,
    }),

    description: Field.richtext({
      label: 'Description',
    }),

    status: Field.select({
      label: 'Status',
      required: true,
      defaultValue: 'todo',
      options: [
        { label: 'To Do', value: 'todo' },
        { label: 'In Progress', value: 'in_progress', color: 'blue' },
        { label: 'Done', value: TASK_DONE_STATUS, color: 'green' },
      ],
    }),

    due_at: Field.datetime({
      label: 'Due',
    }),

    assignee_id: Field.user({
      label: 'Assignee',
      defaultValue: 'current_user',
    }),

    completed_at: Field.datetime({
      label: 'Completed At',
      readonly: true,
      description: 'Written by the platform when the status becomes Done, and cleared when it leaves Done.',
    }),

    // The primary record (see the docblock): the object half, then the id
    // half resolved through it. Optional and writable; both or neither.
    // 255 wide, the width of every table's primary key, so the
    // `(object_name, record_id)` index below is expressible on MySQL.
    object_name: Field.text({
      label: 'Related Object',
      maxLength: 255,
      description: 'Machine name of the object of the record this task is about. Set together with Related To, or neither.',
    }),

    record_id: Field.text({
      label: 'Related To',
      maxLength: 255,
      referenceVia: 'object_name',
      description: 'The record this task is about. It can be a record of any object.',
    }),

    // The owner anchor `sharingModel: 'private'` reads. Declared because a
    // `sys_*` object is never given the injected one; same shape as the
    // injected column (a reassignable lookup to `sys_user`).
    owner_id: Field.lookup('sys_user', {
      label: 'Owner',
    }),
  },

  indexes: [
    { fields: ['assignee_id', 'status'] },
    { fields: ['owner_id'] },
    { fields: ['object_name', 'record_id'] },
  ],

  enable: {
    files: true,
    // A member's agent answers "which of my tasks are overdue?" with the MCP
    // record tools (list, describe, query, get one, aggregate). It reads the
    // rows the member's own list shows, because the same gates decide both:
    // this object's private sharing (the owner, and the assignee through
    // `sys_task_assignee`). The primary record is served as the raw
    // `object_name` + `record_id` pair; no read tool names that record past
    // the member's own read of it. Read only: no MCP write tool opens a
    // `sys_*` object, so a change an agent makes goes through an action that
    // declares its own `ai.exposed`.
    aiReadable: true,
  },
});
