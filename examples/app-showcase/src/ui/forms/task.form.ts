// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineForm, P } from '@objectstack/spec';

/**
 * [ADR-0159] The task's named forms: one per form layout, `simple`, `tabbed`
 * and `wizard` (a form's `type` is its LAYOUT only, ADR-0050). Each is a
 * `form` item because an action of `type: 'form'` opens it (ADR-0159 D1),
 * and each keeps the name it was served under as a member of the task's view
 * container, so every `/forms/showcase_task.KEY` link and section key holds.
 *
 * They are not the task's record create and edit forms: those lay a task out
 * by the object's `fieldGroups`. Where a form opens — the drawer, the full
 * page — is the caller's open mode, never the form's.
 *
 *   showcase_task.form    ← Log Time, New Task, the Overview page's Create Task
 *   showcase_task.tabbed  ← New Task (Tabbed), the task list toolbar
 *   showcase_task.wizard  ← New Task (Wizard), the task list toolbar
 *   showcase_task.split   ← Edit in Tabs, a task row's actions
 *   showcase_task.quick   ← Quick Edit, a task row's actions
 */

// simple ── single-section form ──────────────────────────────────────
export const TaskForm = defineForm({
  name: 'showcase_task.form',
  object: 'showcase_task',
  type: 'simple',
  sections: [
    {
      // #8231 remainder — a stable `name` is the only thing that makes
      // this heading translatable; see `_sections.task` in
      // `system/translations/index.ts`.
      name: 'task',
      label: 'Task',
      columns: 2,
      fields: [
        { field: 'title', required: true },
        { field: 'project', required: true },
        { field: 'assignee' },
        { field: 'status', required: true },
        { field: 'priority' },
        { field: 'due_date' },
        // Form-level conditional visibility (FormField.visibleWhen, CEL):
        // the notes box only appears while the task is Urgent. Data-level
        // counterpart is `visibleWhen` on invoice.paid_on.
        // Width via the semantic `span` (#2578): 'full' = whole row at any
        // derived column count — the primary primitive; absolute colSpan
        // is legacy and lint-discouraged.
        { field: 'notes', visibleWhen: P`record.priority == 'urgent'`, span: 'full' },
      ],
    },
  ],
});

// tabbed ── sections rendered as tabs ────────────────────────────────
export const TaskTabbedForm = defineForm({
  name: 'showcase_task.tabbed',
  object: 'showcase_task',
  type: 'tabbed',
  sections: [
    { name: 'overview', label: 'Overview', columns: 2, fields: ['title', 'project', 'assignee', 'status'] },
    { name: 'schedule', label: 'Schedule', columns: 2, fields: ['start_date', 'end_date', 'due_date', 'progress'] },
    { name: 'details', label: 'Details', columns: 1, fields: ['estimate_hours', 'labels', 'location', 'notes'] },
  ],
});

// wizard ── step-by-step creation ────────────────────────────────────
export const TaskWizardForm = defineForm({
  name: 'showcase_task.wizard',
  object: 'showcase_task',
  type: 'wizard',
  sections: [
    { name: 'step_basics', label: 'Basics', columns: 1, fields: ['title', 'project'] },
    { name: 'step_assign', label: 'Assignment', columns: 1, fields: ['assignee', 'priority'] },
    { name: 'step_schedule', label: 'Schedule', columns: 2, fields: ['start_date', 'end_date', 'due_date'] },
  ],
});

// tabbed, two sections ── was the `split` form until `type` became a
// layout (ADR-0050): each section now gets its own tab instead of a pane.
// The key and the section names stay, so the `_sections.split_*`
// translations keep resolving.
export const TaskSplitForm = defineForm({
  name: 'showcase_task.split',
  object: 'showcase_task',
  type: 'tabbed',
  sections: [
    { name: 'split_task', label: 'Task', columns: 1, fields: ['title', 'status', 'assignee'] },
    { name: 'split_schedule', label: 'Schedule', columns: 1, fields: ['start_date', 'due_date', 'progress'] },
  ],
});

// simple ── quick edit; was a `drawer` form until `type` became a layout
// (ADR-0050). Whoever opens it decides the container.
export const TaskQuickForm = defineForm({
  name: 'showcase_task.quick',
  object: 'showcase_task',
  type: 'simple',
  // #8231 remainder — `name` is what makes the heading translatable; see
  // `_sections.quick_edit` in `system/translations/index.ts`.
  sections: [{ name: 'quick_edit', label: 'Quick Edit', columns: 1, fields: ['status', 'priority', 'progress'] }],
});
