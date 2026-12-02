// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineAction } from '@objectstack/spec/ui';

// The action-GATING matrix (`visible` / `requiredPermissions` across all four
// action surfaces, and one predicate per field type) lives in its own file —
// it is a coverage fixture for the gates, not another ActionType specimen.
import { allPredicateMatrixActions } from './predicate-matrix.action.js';

export * from './predicate-matrix.action.js';

const task = 'showcase_task';
const invoice = 'showcase_invoice';
const fieldZoo = 'showcase_field_zoo';

/**
 * Action matrix — covers every `ActionType` (script / url / flow / modal /
 * api / form) surfaced across a spread of `ActionLocation`s (toolbar, row,
 * record header/more, related list, record section) — plus two HEADLESS
 * actions (`locations: []`), which is a declaration in its own right, not an
 * omission: callable over REST/MCP/AI with the capability gate and audit trail
 * intact, claiming no UI surface.
 */

/**
 * The declarative record write (`operation: 'update'` + `patch`), shown on each
 * row and the record header.
 *
 * ## Why a declared write and not a script body
 *
 * The platform action route performs this write itself, ONCE, on the current
 * record, as the CALLER — never system-elevated — so the caller's object, row
 * and field permissions, the task's hooks and its validations apply exactly as
 * they do to the Edit button (`executeDeclarativeUpdateAction`,
 * `packages/runtime/src/action-execution.ts`). A member who may read a task but
 * not edit it is refused here with the same `403 PERMISSION_DENIED` an edit
 * gets, and nothing is written.
 *
 * It used to be a `type: 'script'` body writing through `ctx.api`. A body is
 * trusted application code: its `ctx.api` runs `isSystem`
 * (`buildActionExecutionContext`), outside the caller's RLS and FLS, so a body
 * that writes is an elevation for everyone who can see the button. The rule
 * this app models:
 *   - a record action that only sets fields of the current record DECLARES the
 *     write, as here, and inherits the edit grant it is a shortcut for;
 *   - a script body is for logic the caller's own permissions cannot express;
 *     one that writes gates itself with `requiredPermissions` (ADR-0066 D4),
 *     because nothing else stands between a caller and its elevated `ctx.api`.
 *
 * It flips the dedicated `done` flag and `progress` rather than the `status`
 * select on purpose: `status` is governed by the `task_status_flow`
 * state-machine (only `in_review -> done` is a legal direct jump), so writing
 * `status: 'done'` from a Backlog/To Do/In Progress row would be rejected. The
 * `done` boolean is the completion flag that works from any state.
 */
export const MarkDoneAction = defineAction({
  name: 'showcase_mark_done',
  label: 'Mark Done',
  icon: 'check',
  objectName: task,
  operation: 'update',
  patch: { done: true, progress: 100 },
  // #17319 — the dispatch contract this write is declared for: it writes the
  // CURRENT record, and the route refuses an update with no record id (400).
  // An aggregate wiring would dispatch once with none, so declaring it makes
  // that wiring a build-time refusal (`action-dispatch-contract-mismatch`)
  // instead of a failure on every click.
  execution: 'perRecord',
  // Names the task it wrote (ux-conventions.write-feedback: a record-level write
  // names the record). The runner fills a `{{ }}` hole over `record`, the
  // record the dispatch ran against; an unbound path prints empty, so a list
  // row whose view does not project `title` falls back to the object wording
  // through `default`.
  successMessage: "{{ record.title | default:'Task' }} marked done.",
  // Hide once the task is complete. Gate on `record.done` (the boolean this
  // action sets) so the button vanishes after a successful click and stays
  // hidden on finished records (the "why is it still here?" report). NOTE the
  // `record.`-prefix: the ActionEngine evaluates a record-header action's
  // `visible` against `{ record, recordId, … }` with fail-closed semantics, so
  // a bare `done`/`status` throws (field not at top level) and silently hides
  // the action.
  //
  // #8990 — `has()` guards the SPARSE action face: this action reaches
  // `record_row`, so its predicate binds a list row carrying only the view's
  // `$select` projection, and CEL aborts with `No such key: done` on any task
  // list that does not project the column (fail-closed, the button silently
  // is not offered). The comparison is `!= true` rather than the older
  // `!record.done` because a bare `!` on a projected-but-NULL column faults
  // `no such overload: !null`, while `!=` against a literal never faults and
  // still reads an unset `done` as "not done". `has()` alone is therefore the
  // whole guard here. Rule: `packages/objectql/src/declared-fields.ts`.
  visible: 'has(record.done) && record.done != true',
  // No `record_section`: the Task Detail header already draws it, and its
  // quick-actions bar carries only what the header does not (one action row).
  // `selection`: the selection bar of every task grid (objectstack#36496).
  locations: ['record', 'selection'],
  refreshAfter: true,
});

/**
 * The hook-REFUSAL specimen, a declarative record write like Mark Done above.
 * Reopening a finished task is refused by the `showcase_guard_task_reopen`
 * beforeUpdate hook (`src/data/hooks/index.ts`), so a click on this action
 * always fails, by design: the write the platform performs as the caller is
 * aborted and the hook's sentence is what the user must be told. The action
 * route answers it as a 4xx carrying that sentence, and the console owes
 * exactly one error toast that contains it. Platform checklist item
 * `records-forms.script-action-hook-refusal-toast` drives this. A caller who may
 * not edit the task never reaches the hook: the write is refused `403` first,
 * as an edit would be.
 *
 * Shown only on finished tasks — the only records the refusal applies to.
 */
export const ReopenTaskAction = defineAction({
  name: 'showcase_reopen_task',
  label: 'Reopen',
  icon: 'rotate-ccw',
  objectName: task,
  operation: 'update',
  patch: { done: false },
  execution: 'perRecord',
  // #8990 — `has()` guards the sparse `record_row` face, as on Mark Done.
  visible: 'has(record.done) && record.done == true',
  // The task list's row menu only. The Task Detail page's header lists its
  // action ids explicitly (`showcase_task_detail`, `kind: 'full'`), and
  // `test/record-action-location-hosts.test.ts` holds that list equal to the
  // task's `record` / `record_page` set, so adding `record_page` here
  // means adding the id to that header too.
  locations: ['record_row'],
  refreshAfter: true,
});

/** url — navigate out, from the row overflow menu. */
export const OpenDocsAction = defineAction({
  name: 'showcase_open_docs',
  label: 'Open Docs',
  icon: 'book-open',
  objectName: task,
  type: 'url',
  target: 'https://objectstack.ai',
  locations: ['record_page'], component: 'action:menu',
  refreshAfter: false,
});

/**
 * flow — launch the Reassign screen-flow wizard. Row-level (`record_row`) so the
 * row's `recordId` flows into the flow, which collects `new_assignee` via a
 * `screen` node and writes it back with `update_record`. The objectui
 * FlowRunner renders the screen and resumes the run.
 */
export const BulkReassignAction = defineAction({
  name: 'showcase_bulk_reassign',
  label: 'Reassign…',
  icon: 'users',
  objectName: task,
  type: 'flow',
  target: 'showcase_reassign_wizard',
  locations: ['record_row', 'list'],
  refreshAfter: true,
});

/** modal — open a dialog/page. */
export const QuickViewAction = defineAction({
  name: 'showcase_quick_view',
  label: 'Quick View',
  icon: 'eye',
  objectName: task,
  type: 'modal',
  target: 'showcase_component_gallery',
  locations: ['record_row'],
  refreshAfter: false,
});

/**
 * api — call an endpoint. The target is this app's declared
 * `showcase_recalc_estimates_api` (src/system/apis/), a `type: 'flow'` endpoint
 * whose flow writes as the caller — no handler code.
 */
export const RecalcEstimateAction = defineAction({
  name: 'showcase_recalc_estimate',
  label: 'Recalculate Estimate',
  icon: 'calculator',
  objectName: task,
  type: 'api',
  target: '/api/v1/apps/showcase/recalc',
  // #17319 — one POST per record; the endpoint's flow reads the single id as a
  // list of one. Its aggregate twin below is a SEPARATE action against the same
  // endpoint, which is what the platform used to require: one body, one
  // contract, and until this key no way to say which.
  execution: 'perRecord',
  // Names the task (see MarkDoneAction's note on the hole and its fallback).
  successMessage: "Estimate recalculated for {{ record.title | default:'the task' }}.",
  // `record_section`: the Task Detail page's `record:quick_actions` bar names
  // it, and the engine location-filters even explicitly-named actions. And
  // `record_page` folded into the header's ⋯ (`component: 'action:menu'`,
  // formerly `record_more`; objectstack#36150): the authored page is drawn on the
  // desktop full page only, and on a phone or in the side drawer the task
  // takes the standard page, which draws no `record_section` action — the
  // ⋯ overflow is where the action is found there. The authored header lists
  // its action ids and leaves this one out, so the full page still draws it
  // once, in the bar. `selection`: the selection bar of every task grid
  // (objectstack#36496), one POST per selected record.
  locations: ['record_section', 'record_page', 'selection'], component: 'action:menu',
  // The endpoint is record-scoped and rejects a body without an id. On a
  // record surface the page supplies it; invoked from a LIST ROW (see the
  // `legacy_row_actions` view) nothing else can, so name the body key the
  // clicked row's id should be written to.
  recordIdParam: 'recordId',
  refreshAfter: true,
});

/**
 * api, AGGREGATE-dispatched — the `execution: 'aggregate'` specimen
 * (objectui#3139). Since #17319 the ACTION declares the contract its body is
 * written for (`execution: 'aggregate'`, below) and the VIEW performs the
 * dispatch through a `bulkActionDefs` entry naming it with the same key and
 * value (see `task.view.ts` → `bulk_actions`); a `selection` placement of it is
 * now refused at authoring time instead of quietly recalculating one row. The
 * renderer then dispatches it ONCE for the whole selection, with every
 * selected id in `params._selectedIds` — the recalc endpoint's flow runs the
 * per-task recalculation for every one of them in that single call (the
 * "one zip for N devices" shape, minus the zip). Contrast with
 * RecalcEstimateAction above: same endpoint, one POST per record.
 *
 * `locations` is a SEPARATE declaration from that selection-bar entry, which
 * the view owns. It is not redundant, and it is not an opt-out of anything:
 * since objectui#3142 an action renders at a location only if it DECLARES
 * that location. That release collapsed four disagreeing renderers onto one
 * membership predicate (`actionRendersAt`, objectui
 * `packages/types/src/ui-action.ts`), so a missing or EMPTY `locations`
 * matches NO location at all — an action nobody placed has no UI surface,
 * which is precisely the inert shape this repo's `action-no-placement` rule
 * warns about (`packages/lint/src/validate-action-locations.ts`), and `[]` is
 * that same nowhere said deliberately (see NewTaskAction).
 *
 * So `record_page` folded into the ⋯ here is an explicit SINGLE-RECORD placement, not a way of
 * dodging an everywhere-default: it puts the action in the record overflow
 * menu, where the dispatch carries exactly one id and the recalc endpoint's
 * flow reads it as a list of one (via `recordIdParam`). Placement being
 * declared rather than inherited is also what keeps the action off the LIST
 * TOOLBAR — a toolbar dispatch would carry neither a selection (no
 * `_selectedIds`) nor a record id, and the endpoint would reject it — but
 * that is a consequence of naming one location, not the reason for naming it.
 */
export const RecalcSelectionAction = defineAction({
  name: 'showcase_recalc_selection',
  label: 'Recalculate Selection',
  icon: 'calculator',
  objectName: task,
  type: 'api',
  target: '/api/v1/apps/showcase/recalc',
  // #17319 — ONE dispatch for the whole selection, every id in
  // `params._selectedIds`. The view's `bulkActionDefs` entry still performs
  // the dispatch; this declares what the body was written to receive, so a
  // `selection` placement of it is refused rather than silently
  // recalculating one row out of ten.
  execution: 'aggregate',
  // This toast shows only at the single-record placement below: the selection
  // bar's aggregate dispatch runs with the success toast off and reports its
  // own count (`Succeeded N / M`), and the copy's holes bind `record` and
  // `result`, never the selection. So it names the record it ran against, and
  // says "the whole selection" only when no record is bound.
  successMessage: "Estimates recalculated for {{ record.title | default:'the whole selection' }}.",
  locations: ['record_page'], component: 'action:menu',
  recordIdParam: 'recordId',
  refreshAfter: true,
});

/** form — open a parameter form dialog. */
export const LogTimeAction = defineAction({
  name: 'showcase_log_time',
  label: 'Log Time',
  icon: 'clock',
  objectName: task,
  type: 'form',
  // Targets the task's simple `form` item, `showcase_task.form`
  // (`ui/forms/task.form.ts`). `showcase_task.default` is the default LIST
  // view, so pointing a form action there opens a list as a form — a build
  // error (#2554).
  target: 'showcase_task.form',
  locations: ['record_page', 'record_related'],
  refreshAfter: true,
});

/**
 * headless command action — "New Task" (`locations: []`).
 *
 * `type: 'form'` + an `OBJECT.KEY` `form` item target, structurally
 * identical to `LogTimeAction` above. It used to be `type: 'modal'` +
 * `target: 'showcase_component_gallery'` — a command labelled "New Task" whose
 * target named the showcase HOME PAGE, so the dispatch opened the welcome page
 * inside a dialog with zero form controls and nothing to create a task with
 * (#6739).
 *
 * The fix is the TYPE, not the target. A `type: 'modal'` target names a PAGE
 * and only a page: the spec TSDoc (`packages/spec/src/ui/action.zod.ts`), the
 * published docs (`content/docs/ui/actions.mdx`) and `defineStack`'s
 * cross-reference walk (`packages/spec/src/stack.zod.ts`) all say so, and the
 * walk REJECTS a registered modal action whose target is not a declared page —
 * so "just point the modal at `showcase_task`" is a build error, not a fix
 * (maintainer ruling, #6739). Opening an object's form is what `type: 'form'`
 * is for, and it is validated: a form target pointing at a LIST view is itself
 * a build error (#2554, see LogTimeAction).
 *
 * Coverage is not lost: `QuickViewAction` above is the corpus's
 * modal-targeting-a-page specimen, and there the "open a dialog/page" semantics
 * match its "Quick View" label.
 *
 * Its PLACEMENT is the separate fork of the same card. This declared
 * `locations: ['global_nav']` until #6888 retired that value: no product
 * surface ever rendered it, so the declaration placed the action nowhere. It is
 * headless now — `[]`, "nowhere, deliberately" — rather than naming a location
 * nothing serves. Nothing is stranded by that: the showcase's live "Create
 * Task" path is the Overview page's `element:button` CTA (`../pages/index.ts`),
 * which carries an INLINE action of the same name and is what a user actually
 * clicks. No replacement placement was invented here — choosing one is a
 * product decision about the showcase, not a consequence of the retirement
 * (flagged on #6888).
 */
export const NewTaskAction = defineAction({
  name: 'showcase_new_task',
  label: 'New Task',
  icon: 'plus',
  objectName: task,
  type: 'form',
  target: 'showcase_task.form',
  locations: [],
  refreshAfter: true,
});

/**
 * [ADR-0159 D1] One door per form layout. A `form` item is a named form that
 * something opens, so each of the task's layout forms (`ui/forms/task.form.ts`)
 * is opened by one `type: 'form'` action: the two create layouts from the task
 * list's toolbar, the two edit layouts from a task's row, where the form page
 * loads the record it was opened on (`?recordId=`).
 */
export const NewTaskTabbedAction = defineAction({
  name: 'showcase_new_task_tabbed',
  label: 'New Task (Tabbed)',
  icon: 'layout-panel-top',
  objectName: task,
  type: 'form',
  target: 'showcase_task.tabbed',
  locations: ['list'],
  refreshAfter: true,
});

export const NewTaskWizardAction = defineAction({
  name: 'showcase_new_task_wizard',
  label: 'New Task (Wizard)',
  icon: 'list-ordered',
  objectName: task,
  type: 'form',
  target: 'showcase_task.wizard',
  locations: ['list'],
  refreshAfter: true,
});

export const EditTaskInTabsAction = defineAction({
  name: 'showcase_edit_task_tabs',
  label: 'Edit in Tabs',
  icon: 'columns-2',
  objectName: task,
  type: 'form',
  target: 'showcase_task.split',
  locations: ['record_row'],
  refreshAfter: true,
});

export const QuickEditTaskAction = defineAction({
  name: 'showcase_quick_edit_task',
  label: 'Quick Edit',
  icon: 'pencil',
  objectName: task,
  type: 'form',
  target: 'showcase_task.quick',
  locations: ['record_row'],
  refreshAfter: true,
});

/**
 * Submit an invoice for finance + legal sign-off (§1 demo entry point), a
 * declarative record write like Mark Done above.
 *
 * Flipping `status` to `sent` is exactly the transition the `showcase_invoice_signoff`
 * flow's start gate watches (`status == "sent" && previous.status != "sent"`), so
 * this button opens a fresh 会签 (finance ∧ legal) approval request from the record
 * header — the same request the boot-time demo seeds (src/security/seed-approval-demo.ts),
 * but on demand. The write is an edit of the invoice performed as the caller, so
 * it fires the record-change trigger like any user edit, and only someone who
 * may edit the invoice can submit it: a read-only holder (the auditor's
 * View-All, the ops set's read) is refused `403`. Gated to draft invoices so it
 * disappears once submitted.
 */
export const SubmitForSignoffAction = defineAction({
  name: 'showcase_submit_signoff',
  label: 'Submit for Sign-off',
  icon: 'send',
  objectName: invoice,
  operation: 'update',
  patch: { status: 'sent' },
  // Names the invoice by its number (see MarkDoneAction's note on the hole).
  successMessage: "{{ record.name | default:'Invoice' }} submitted for finance + legal sign-off.",
  // Only on invoices not yet sent. `record.`-prefixed comparison, per the
  // ActionEngine's fail-closed CEL evaluation (see MarkDoneAction's note).
  // #8990 — `has()` guards the sparse face this reaches via `record_row`; the
  // `!=` against a literal never faults on a projected NULL, so `has()` alone
  // is the whole guard.
  visible: "has(record.status) && record.status != 'sent'",
  locations: ['record'],
  refreshAfter: true,
});

/**
 * api — print the invoice to a PDF, as the user who clicks it.
 *
 * The target is `@objectstack/service-print`'s door, `POST
 * /api/v1/print/records`, which `PrintServicePlugin` mounts (composed in
 * `objectstack.config.ts`). The door prints the record on the invoice's
 * default record page, `showcase_invoice_document`, the page that declares
 * `print`, and answers the PDF itself as a download; it stores nothing on the
 * invoice. The body is the door's whole request: the clicked record's id
 * (`recordIdParam`) and the three constant fields (`bodyExtra`); `app` is the
 * console route segment the record opens in.
 *
 * ⚠️ This action does not deliver the PDF yet. The action doors relay JSON
 * answers only and answer the door's PDF with their own `502`, so with a print
 * engine configured every click renders the PDF and then reports an error.
 * How a declared action delivers a file download is an open console decision;
 * until it lands, the PDF is had by calling the door itself with the same body.
 *
 * Its availability is the user's access to the record: a row or a record the
 * user cannot read is not shown to them, and a page is never gated apart from
 * the data it shows. Read access is the whole permission a print asks. The
 * door re-judges every print anyway, and each of its refusals reaches the user
 * as the action's error: no print engine configured (the showcase composes
 * none by default: set `OS_PRINT_CHROMIUM_PATH` or
 * `OS_PRINT_BROWSER_ENDPOINT`, and `OS_PRINT_CONSOLE_URL`), a record they
 * cannot read, an impersonation session.
 *
 * `record_row` puts it in the invoice list's row menu, where the console draws
 * it. `record_page` is its record-page placement, beside Submit for Sign-off.
 * ⚠️ The console draws record-header actions in a page's `page:header`, and a
 * print page may not hold one, so on the invoice's record page (a print page)
 * neither action is drawn until the console gives a print page a header host.
 */
export const GenerateInvoicePdfAction = defineAction({
  name: 'showcase_generate_invoice_pdf',
  label: 'Generate PDF',
  icon: 'file-text',
  objectName: invoice,
  type: 'api',
  target: '/api/v1/print/records',
  method: 'POST',
  // One print per record: the door takes one record id.
  execution: 'perRecord',
  recordIdParam: 'recordId',
  bodyExtra: { app: 'com.example.showcase', object: invoice, page: 'showcase_invoice_document' },
  successMessage: 'The invoice was printed to PDF.',
  locations: ['record'],
  refreshAfter: true,
});

/**
 * script — the **action-param widget gallery** (ADR-0059). One inline param of
 * every non-trivial widget type, so the `ActionParamDialog` renders each real
 * field widget (not a text box): richtext editor, color picker, date picker,
 * select, number, the AutoNumber widget for an `autonumber` param, and — the
 * ⚠️ ones — `image`/`file` uploads through the ambient UploadProvider with
 * `multiple` / `accept` / `maxSize` honored, and the **upload guard** (Confirm
 * stays disabled while a file is still uploading). Lives on Field Zoo, the
 * "one specimen of everything" object, next to its every-field-type record.
 *
 * The body just echoes the received keys — the point is the dialog, not a side
 * effect — so it needs no capabilities.
 */
export const ActionParamGalleryAction = defineAction({
  name: 'showcase_action_param_gallery',
  label: 'Action Param Gallery',
  icon: 'sparkles',
  objectName: fieldZoo,
  type: 'script',
  params: [
    { name: 'p_text', type: 'text', label: 'Title', required: true, placeholder: 'A short title' },
    { name: 'p_richtext', type: 'richtext', label: 'Rich note', helpText: 'Renders the rich-text editor, not a plain textarea.' },
    {
      name: 'p_priority', type: 'select', label: 'Priority', defaultValue: 'normal',
      options: [
        { label: 'Low', value: 'low' },
        { label: 'Normal', value: 'normal' },
        { label: 'High', value: 'high' },
      ],
    },
    { name: 'p_date', type: 'date', label: 'Effective date' },
    // #3405 — an INLINE record picker. `reference` names the object the picker
    // searches; without it the param would degrade to a "paste the record id
    // (UUID)" text box, which is what shipped before. Accounts are seeded with
    // enough volume (incl. a CJK name) to exercise search here.
    {
      name: 'p_account', type: 'lookup', reference: 'showcase_account', label: 'Related account',
      helpText: 'Inline lookup param — searchable record picker, no UUID typing.',
    },
    // #3405 — the same inline picker aimed at a SYSTEM object. This is the
    // shape the bug was reported against (PLAT-DEF-005: "assign an inspector"
    // handed the supervisor a box wanting a pasted UUID), so it earns its own
    // specimen: `sys_user` is not one of the app's own objects, and a person is
    // the reference a human is least able to identify by id.
    {
      name: 'p_assignee', type: 'lookup', reference: 'sys_user', label: 'Assignee',
      helpText: 'Inline lookup at a system object — searchable by name/email, never a UUID.',
    },
    { name: 'p_color', type: 'color', label: 'Accent color', defaultValue: '#7C3AED' },
    // Spec `autonumber` param → the AutoNumber widget (read-only, auto-assigned).
    { name: 'p_reference', type: 'autonumber', label: 'Reference #' },
    // ⚠️ image/file uploads: real widget + upload guard + multiple/accept/maxSize.
    { name: 'p_cover', type: 'image', label: 'Cover image', accept: ['image/*'], maxSize: 5 * 1024 * 1024 },
    {
      name: 'p_attachments', type: 'file', label: 'Attachments', multiple: true,
      accept: ['application/pdf', 'image/*'], maxSize: 10 * 1024 * 1024,
      helpText: 'Confirm stays disabled while a file is still uploading (ADR-0059 upload guard).',
    },
  ],
  body: {
    language: 'js',
    // No side effect — the value of this action is the dialog's widgets. Echo
    // the keys the dialog collected so the result dialog shows something.
    source: 'return { ok: true, received: Object.keys(input || {}) };',
    capabilities: [],
  },
  successMessage: 'Params received — every widget type rendered through the shared field-widget map.',
  locations: ['record'],
  refreshAfter: false,
});

/**
 * script — the `disabled` predicate specimen. Where `visible` HIDES an action
 * (see MarkDoneAction), `disabled` keeps it ON SCREEN but greyed until its
 * precondition holds: Archive stays visible on every task and only becomes
 * clickable once the task is done. Same authoring rules as `visible`
 * (`record.`-prefixed, single comparison; disabled when the CEL is TRUE).
 * Exercises the renderer-side wiring (objectui: DeclaredActionsBar +
 * action:button/group/icon/menu) that #1885's follow-through completed.
 */
export const ArchiveTaskAction = defineAction({
  name: 'showcase_archive_task',
  label: 'Archive',
  icon: 'archive',
  objectName: task,
  type: 'script',
  body: {
    language: 'js',
    // No destructive side effect — the specimen's value is the disabled
    // behavior itself; echo which record would be archived.
    source:
      "var id = ctx.recordId || (ctx.record && ctx.record.id) || input.recordId;" +
      "return { ok: true, archived: id };",
    capabilities: [],
  },
  // Names the task (see MarkDoneAction's note on the hole and its fallback).
  successMessage: "{{ record.title | default:'Task' }} archived (demo — no data changed).",
  // Disabled while the task is not done — visible either way. #8990: `has()`
  // for the sparse face; `!=` against a literal cannot fault, so no `!= null`.
  disabled: 'has(record.done) && record.done != true',
  // What the greyed button says while `disabled` holds: why it is
  // unavailable and what unlocks it. Without it the console falls back to
  // "Not available for this record", which names neither. Display only; it
  // never gates the dispatch.
  disabledReason: 'Mark the task done first.',
  locations: ['record_page'],
  refreshAfter: false,
});

/**
 * script, **OBJECT-LESS** — the `global` action specimen (framework#3913).
 *
 * Every other action here declares an `objectName`. This one deliberately does
 * NOT, which is the whole point: `objectName` is optional, and an action
 * without one is an *object-less* action. `AppPlugin` registers it under the
 * canonical `'global'` engine key (`action.object || 'global'`), and it is
 * reachable over REST at BOTH object-less URL shapes:
 *
 *   POST /api/v1/actions/global/showcase_portfolio_snapshot
 *   POST /api/v1/actions//showcase_portfolio_snapshot      ← empty object segment
 *
 * Why the app needed this: framework#3913 was filed because object-less actions
 * were unreachable (registered under `'global'`, looked up under `'*'`), and its
 * follow-up found the empty-segment URL had no route registration at all. Both
 * were fixed blind — the showcase, the "one specimen of everything" app, had no
 * object-less action, so neither the dispatch path nor either URL shape had a
 * live specimen to exercise. This is that specimen.
 *
 * The body is genuinely object-less: it counts across SEVERAL objects, so there
 * is no single record or object the action could sensibly hang off. It is
 * HEADLESS for the same reason — an object-less action has no row and no record
 * header to render on — which `locations: []` declares outright: callable over
 * REST/MCP/AI, with its capability gate, param contract and audit trail intact,
 * and claiming no UI surface. It used to say `locations: ['global_nav']`, which
 * meant the same thing in intent but named a location no renderer served;
 * #6888 retired that value and this is the declaration it always meant.
 */
export const PortfolioSnapshotAction = defineAction({
  name: 'showcase_portfolio_snapshot',
  label: 'Portfolio Snapshot',
  icon: 'gauge',
  // NO objectName — this is what makes it an object-less ('global') action.
  type: 'script',
  body: {
    language: 'js',
    source:
      "var accounts = await ctx.api.object('showcase_account').count({});" +
      "var projects = await ctx.api.object('showcase_project').count({});" +
      "var invoices = await ctx.api.object('showcase_invoice').count({});" +
      "return { ok: true, scope: 'global', accounts: accounts, projects: projects, invoices: invoices };",
    capabilities: ['api.read'],
  },
  successMessage: 'Portfolio snapshot taken.',
  locations: [],
  refreshAfter: false,
  ai: {
    exposed: true,
    description:
      'Count the accounts, projects and invoices in this workspace. Use when the user asks how big the portfolio is, or for a quick health snapshot across objects.',
  },
});

export const allActions = [
  MarkDoneAction,
  ReopenTaskAction,
  OpenDocsAction,
  BulkReassignAction,
  QuickViewAction,
  RecalcEstimateAction,
  RecalcSelectionAction,
  LogTimeAction,
  NewTaskAction,
  NewTaskTabbedAction,
  NewTaskWizardAction,
  EditTaskInTabsAction,
  QuickEditTaskAction,
  SubmitForSignoffAction,
  GenerateInvoicePdfAction,
  ActionParamGalleryAction,
  ArchiveTaskAction,
  PortfolioSnapshotAction,
  ...allPredicateMatrixActions,
];
