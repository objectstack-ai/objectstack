// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { cel, P } from '@objectstack/spec';

/**
 * Project — the realistic backbone object. Demonstrates lookup relations,
 * a formula field, a select that drives Kanban grouping, date fields that
 * drive Gantt/timeline views, validations, and a status state machine.
 */
export const Project = ObjectSchema.create({
  name: 'showcase_project',
  // [ADR-0090 D1] Explicit grandfather stamp: record isolation for this demo
  // object is RLS-owned / intentionally public; without this the new secure
  // default (unset OWD => private) would owner-filter it.
  sharingModel: 'public_read_write',
  label: 'Project',
  pluralLabel: 'Projects',
  icon: 'folder-kanban',
  color: 'orange',
  description: 'A delivery project for an account.',

  // [#2727 / #2970] Opt in to the generic Attachments panel on the record
  // detail page — projects carry briefs, SOWs, and deliverable files. This is
  // the showcase's files-enabled object for browser-dogfooding the attachments
  // surface (upload / list / download / delete + parent-derived access).
  enable: { files: true },

  // [ADR-0085 §5] The record's sections: the create and edit forms and the
  // drawer lay a project out by these groups, each listing its members in
  // display order. The fields no group lists (budget_remaining, labels,
  // team_members and the two task roll-ups) follow in a trailing untitled
  // section. No group names a related list, so the Tasks table is not inlined
  // in the form: tasks are added over time, not entered with the project.
  // The record page's tabs: the Tasks list names its columns (the project's
  // layout, objectstack#41415). The lists drawn before it in registration
  // order are named ahead of it, and `'*'` keeps every other list after it,
  // so no tab moved when the columns left `showcase_task.project`.
  relatedLists: [
    'showcase_client_brief',
    'showcase_field_zoo',
    'showcase_project_membership',
    { list: 'showcase_task', columns: ['title', 'status', 'priority', 'assignee', 'due_date'] },
    '*',
  ],

  fieldGroups: [
    { key: 'project', label: 'Project', fields: ['name', 'account', 'status', 'health', 'owner'] },
    { key: 'budget_schedule', label: 'Budget & Schedule', fields: ['budget', 'spent', 'start_date', 'end_date'] },
  ],

  fields: {
    name: Field.text({ label: 'Project Name', required: true, searchable: true, maxLength: 200 }),
    // The read-side mirror of inline editing: the Account's record DETAIL page
    // auto-renders a "Projects" list — derived from this lookup relationship,
    // with NO page config. Where it sits and what it shows is the Account's
    // layout: its field group `projects` places it as a table in the details,
    // its title is the group's label, and its columns are the Account's
    // `relatedLists` entry (objectstack#41415).
    account: Field.lookup('showcase_account', {
      label: 'Account',
      required: true,
    }),
    status: Field.select({
      label: 'Status',
      required: true,
      options: [
        { label: 'Planned', value: 'planned', default: true, color: '#94A3B8' },
        { label: 'Active', value: 'active', color: '#3B82F6' },
        { label: 'On Hold', value: 'on_hold', color: '#F59E0B' },
        { label: 'Completed', value: 'completed', color: '#10B981' },
        { label: 'Cancelled', value: 'cancelled', color: '#EF4444' },
      ],
    }),
    health: Field.select({
      label: 'Health',
      options: [
        { label: 'Green', value: 'green', default: true, color: '#10B981' },
        { label: 'Yellow', value: 'yellow', color: '#F59E0B' },
        { label: 'Red', value: 'red', color: '#EF4444' },
      ],
    }),
    // Money in one fixed currency, as on `showcase_account.annual_revenue`: with
    // no currency code a currency field reads as a bare number (`200,000.00`)
    // beside that column's `US$12,000,000.00`. `spent` declares the same
    // currency as `budget`, so `budget_remaining` subtracts two amounts in one
    // currency.
    budget: Field.currency({
      label: 'Budget',
      min: 0,
      currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' },
    }),
    spent: Field.currency({
      label: 'Spent',
      min: 0,
      defaultValue: 0,
      currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' },
    }),
    // A money result (#22727): `returnType: 'currency'` with the formula's own
    // `currencyConfig` renders it as its sources render, not as a plain number
    // (`200,000`). This pair is what `inferFormulaReturn` stamps for this
    // expression over two USD amounts. `scale: 2` rounds the computed result
    // to cents, so a float subtraction never returns a long fraction.
    budget_remaining: Field.formula({
      label: 'Budget Remaining',
      expression: cel`(record.budget == null ? 0 : record.budget) - (record.spent == null ? 0 : record.spent)`,
      returnType: 'currency',
      currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' },
      scale: 2,
    }),
    start_date: Field.date({ label: 'Start Date' }),
    end_date: Field.date({ label: 'Target End Date' }),
    // The owner's email, as text. Labelled apart from the platform-injected
    // `owner_id` lookup, which is the one field here labelled "Owner".
    owner: Field.text({ label: 'Owner Email', maxLength: 200 }),
    // Multi-value fields — the payload for the grid's *bulk-edit* showcase. A
    // multiselect (fixed options) and a multi-user field are exactly the two
    // shapes that, before #2185, the bulk dialog could not set: its people /
    // select picker collapsed to a single value and overwrote the array. The
    // list view's `bulkActionDefs` below now sets both with real multi-select
    // controls, writing an array patch.
    labels: {
      type: 'multiselect',
      label: 'Labels',
      options: [
        { label: 'Frontend', value: 'frontend', color: '#3B82F6' },
        { label: 'Backend', value: 'backend', color: '#8B5CF6' },
        { label: 'Design', value: 'design', color: '#EC4899' },
        { label: 'QA', value: 'qa', color: '#F59E0B' },
        { label: 'DevOps', value: 'devops', color: '#10B981' },
      ],
    },
    team_members: Field.user({ label: 'Team Members', multiple: true }),
    // Roll-up summaries — recomputed server-side whenever a child task is
    // inserted / updated / deleted (FK auto-detected: showcase_task.project).
    task_count: Field.summary({
      label: 'Tasks',
      summaryOperations: { object: 'showcase_task', field: 'estimate_hours', function: 'count' },
    }),
    total_estimate: Field.summary({
      label: 'Total Estimate (h)',
      summaryOperations: { object: 'showcase_task', field: 'estimate_hours', function: 'sum' },
    }),
  },

  validations: [
    {
      type: 'cross_field' as const,
      name: 'end_after_start',
      label: 'End After Start',
      description: 'Target end date must be on or after the start date.',
      fields: ['start_date', 'end_date'],
      // Guarded with `!= null`, NOT `has(...)` (#4649). `has(x)` asks whether
      // the key is PRESENT — a declared column holding NULL is present, so
      // `has(a) && has(b) && a < b` still faults on `null < null` and the rule
      // enforced nothing on any project missing a date. It read as a guard and
      // was not one.
      condition: P`record.start_date != null && record.end_date != null && record.end_date < record.start_date`,
      message: 'Target End Date must be on or after the Start Date.',
    },
    {
      type: 'script' as const,
      name: 'spent_within_budget',
      label: 'Spend Within 120% of Budget',
      description: 'Flag projects spending more than 120% of budget.',
      condition: P`record.budget != null && record.spent != null && record.spent > record.budget * 1.2`,
      message: 'Spend exceeds 120% of budget — escalate before continuing.',
      severity: 'error' as const,
    },
    {
      type: 'state_machine' as const,
      name: 'project_status_flow',
      label: 'Project Status Flow',
      description: 'Projects progress through valid status transitions.',
      field: 'status',
      // `transitions` govern UPDATE; `initialStates` (#3165) is the FSM entry
      // point on INSERT — without it a `select` would accept ANY option as the
      // initial value, so a project could be born already `completed`. Requiring
      // `insert` in `events` is what makes the initialStates check run on create.
      events: ['insert', 'update'] as const,
      initialStates: ['planned'],
      // ONE authored sentence answers BOTH refusals this rule can raise —
      // `invalid_initial_state` on insert and `invalid_transition` on update —
      // because `authoredRuleMessage` resolves one key per RULE, not per code.
      // The old wording ("Invalid project status transition.") described only
      // the update half, so a create rejected for being born `active` was told
      // about a "transition" it had not attempted. It is translated at
      // `objects.showcase_project._validations.project_status_flow.message`
      // (#14253) — an authored message is emitted verbatim unless the bundle
      // carries that key, which is why this one used to be the single English
      // sentence on an otherwise zh-CN form.
      message: 'Projects start as Planned, and then move only along the declared status flow.',
      transitions: {
        planned: ['active', 'cancelled'],
        active: ['on_hold', 'completed', 'cancelled'],
        on_hold: ['active', 'cancelled'],
        // `completed → active` is reopen — a real PM affordance (cancelled can
        // already be revived via `planned`), so no status is a dead end.
        completed: ['active'],
        cancelled: ['planned'],
      },
    },
    {
      // Advisory (severity: 'warning') state machine — demonstrates a soft
      // transition guard: health should escalate/de-escalate one step at a
      // time (green↔yellow↔red). A jump (e.g. green→red) is *flagged* (logged
      // server-side) but NOT blocked, unlike the error-severity status flow.
      type: 'state_machine' as const,
      name: 'project_health_progression',
      label: 'Project Health Progression (advisory)',
      description: 'Health should change one step at a time; skips are warned, not blocked.',
      field: 'health',
      events: ['update'] as const,
      severity: 'warning' as const,
      message: 'Health changed by more than one step — confirm this is intentional.',
      transitions: {
        green: ['yellow'],
        yellow: ['green', 'red'],
        red: ['yellow'],
      },
    },
  ],
});
