// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec';
import {
  APPROVAL_STATUSES,
  APPROVAL_STATUS_LABELS,
  APPROVAL_CANCEL_REASONS,
  APPROVAL_CANCEL_REASON_LABELS,
} from '@objectstack/spec/contracts';
import type { ApprovalStatus } from '@objectstack/spec/contracts';

/**
 * The badge colour each request status declares. A select option is coloured
 * only when its author declares a colour (objectstack#36882), so the statuses
 * the renderer used to colour from its value table declare that colour here.
 * `recalled` and `returned` were never in that table (only the retired hash
 * coloured them), so they render neutral.
 */
const APPROVAL_STATUS_COLORS: Partial<Record<ApprovalStatus, string>> = {
  pending: 'yellow',
  approved: 'green',
  rejected: 'red',
  cancelled: 'red',
};

/**
 * sys_approval_request — Live approval instance.
 *
 * ADR-0019: opened by a flow's **Approval node** when the run reaches it; the
 * run suspends until a decision is recorded. The row's lifecycle:
 *
 *   `pending` → (per-approver decisions) → `approved` | `rejected`
 *   `pending` → recalled by submitter → `recalled`
 *   `pending` → its record was deleted → `cancelled` + `cancel_reason`
 *
 * `flow_run_id` / `flow_node_id` tie the request back to the suspended run so a
 * decision can resume it; `current_step` mirrors the node id. `node_config_json`
 * snapshots the Approval node config (approvers / behaviour) the request was
 * opened with.
 *
 * `payload_json` captures a snapshot of the target record: the run's own copy,
 * taken when the run started and the same on every request of the run, so at a
 * later step or a later round it is not what that request was opened on
 * (ADR-0019 R3; `prior_values_json` holds that opening reading).
 * It is retained as **audit evidence of what was actually submitted**, so the
 * column stays whole AT REST; it is served **redacted per reader** — the
 * SUBJECT object's field-level read controls are applied at serve time from
 * the security service's `getReadableFields`, on the approvals-inbox door and
 * on the generic data door alike (#11039).
 *
 * ⛔ Notifications are NOT a consumer of this snapshot, and the audit-evidence
 * sentence above — not "notifications need it" — is why the column holds a
 * full row. See the note on the field itself.
 *
 * @namespace sys
 */
export const SysApprovalRequest = ObjectSchema.create({
  name: 'sys_approval_request',
  label: 'Approval Request',
  pluralLabel: 'Approval Requests',
  icon: 'inbox',
  color: 'orange',
  isSystem: true,
  managedBy: 'engine-owned',
  description:
    'Every approval submitted: ' +
    'who submitted it, which step it is at and who it waits for. Created by approval flows.',
  // [decision 6840464379, as amended by ruling 6849636735 (1B, #32442)] The
  // member baseline (`member_default`) grants every member a read on this
  // object, and the request read gate (`request-read-gate.ts`) narrows the rows
  // to the requests the approvals door would serve that member. The metadata
  // API answers an object the caller may not read as absent (ADR-0106, ruling
  // record 6787890900); with the baseline read, every member is served this
  // definition, projected by their field security. The delegate stays: it
  // answers a caller whose permission sets do not carry that read (a deployment
  // that withdraws it) with the callers its door serves a request to
  // (`ApprovalService.authorizeSchemaRead`).
  schemaReadDelegate: 'approvals',
  // [ADR-0079, ADR-0085] The record title is the flow's label, `process_label`:
  // a STORED column, so every door that serves the row serves its title. The
  // approvals get (`rowFromRequest`) serves it by the display-label chain — the
  // column, else the config snapshot's label, else the humanized machine name —
  // so the request page reached through that get always has a title, and it is
  // never `flow:NAME`. The pointer used to be `display_title`, a formula: a
  // formula has no column, the approvals get served no value for it, and the
  // page fell through to the since-retired `titleFormat`, the machine name and
  // the raw subject record id.
  //
  // The title names no subject record: lists and search name a request by its
  // flow. On the request's own page the console's header names the subject by
  // the `record_title` the approvals get serves for it, linked to it, and
  // keeps this title where the get serves none (objectstack#35415), so a bare
  // record id is never shown there either.
  //
  // Where `process_label` is empty — a row written before the column, until the
  // boot fill labels it (`display-label-backfill.ts`) — the retired
  // `titleFormat` template `{process_name}` drew the machine source; it is gone
  // (refused at save and by `os validate`), and `display_title` draws that same
  // fallback. `sys-approval-display-title.test.ts` and
  // `sys-approval-request-title.integration.test.ts` pin the title.
  displayNameField: 'process_label',
  nameField: 'process_label', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  // [ADR-0085] The flow is named by its label, `process_label`, never by the
  // machine source `process_name` (`flow:NAME`), and the step by its label,
  // `current_step_label`, never by the node id `current_step`, as the request
  // lists name them. The target object is not listed: `object_name` holds its
  // API name, and the record page names it by its label on the card the
  // `record_id` / `object_name` pair draws. The record page's highlights strip
  // is this list minus `record_id`, and the page's bare `record:details` node
  // draws this list minus the strip, so the two move together
  // (`sys-approval-request.page.ts` says why).
  highlightFields: ['process_label', 'record_id', 'status', 'current_step_label', 'submitter_id', 'updated_at'],

  // [#24625] Free-text search (ADR-0061) scans the auto-default set minus the
  // snapshot, `payload_json`. A query naming the snapshot is refused to every
  // reader withheld any field of any object (`payload-predicate-guard.ts`),
  // and a `$search` names every searched column. With the snapshot in the
  // set, one field withheld anywhere — an organization administrator's mail
  // bodies — turned that reader's list search here, and its whole global
  // search sweep, into a 403. A structured filter on the snapshot is
  // unchanged, for the readers the guard admits.
  searchableFields: [
    'process_name', 'process_package', 'process_label', 'object_name', 'record_id', 'submitter_comment', 'status',
    'cancel_reason', 'current_step', 'current_step_label', 'pending_approvers', 'pending_approver_labels',
    'flow_run_id', 'flow_node_id', 'root_run_id', 'record_run_id', 'between_steps_json', 'node_config_json',
  ],

  // Curated built-in list views — render as segmented tabs in the console.
  // Filters use {current_user_id} substitution wired by the console.
  //
  // `all_requests` is declared FIRST, and that position is the contract: when
  // a route names no view, the console opens an object's first declared list
  // view (objectui `ObjectView`: URL view id, `?view=`, `isDefault`, then
  // `views[0]`). A caller-scoped view (`my_pending`, `submitted_by_me`) in
  // first place turned Setup → Routing & Approvals → Approval Requests, and every bare-object door
  // (the record page's object breadcrumb, the object switcher), into a list of
  // the caller's own rows. A caller-scoped list view is never an object's
  // first; an entry that wants one names it. The order decides which view
  // opens, never which rows a caller may read.
  //
  // The display columns (`process_label`, `current_step_label`,
  // `pending_approver_labels`) are ENGINE-WRITTEN snapshots, set by
  // `ApprovalService` on the writes that change the facts they describe. A list
  // reads them as stored and never re-derives a label from flow metadata or
  // resolves an approver address itself; `process_name`, `current_step` and
  // `pending_approvers` keep the machine values every query and decision reads.
  // [#27041] A reader with a locale is served `process_label` and
  // `current_step_label` from the app's language pack where it carries them,
  // overlaid on the read and never stored (`reader-locale-labels-middleware.ts`).
  //
  // The target is the `record_id` column alone. It is the pointer's id half,
  // so the console draws the target record (its object's icon and name) and
  // fetches the type half `object_name` for that cell without a column
  // (objectui#13036). An `object_name` column drew the stored API name as
  // text; no list view shows a pointer's type half
  // (`sys-approval-request-pointer-pair.test.ts`).
  listViews: {
    all_requests: {
      type: 'grid',
      name: 'all_requests',
      label: 'All',
      data: { provider: 'object', object: 'sys_approval_request' },
      columns: ['process_label', 'record_id', 'status', 'current_step_label', 'pending_approver_labels', 'submitter_id', 'updated_at'],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No approval requests yet',
        message:
          'Requests appear when someone submits a record that needs approval. ' +
          'Come here when an approval is stuck and you need to know who it waits for.',
      },
    },
    my_pending: {
      type: 'grid',
      name: 'my_pending',
      label: 'My Pending',
      data: { provider: 'object', object: 'sys_approval_request' },
      columns: ['process_label', 'record_id', 'current_step_label', 'pending_approver_labels', 'submitter_id', 'updated_at'],
      filter: [
        { field: 'status', operator: 'equals', value: 'pending' },
        { field: 'pending_approvers', operator: 'contains', value: '{current_user_id}' },
      ],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 25 },
      emptyState: { title: 'No pending approvals', message: 'You\'re all caught up.' },
    },
    submitted_by_me: {
      type: 'grid',
      name: 'submitted_by_me',
      label: 'I Submitted',
      data: { provider: 'object', object: 'sys_approval_request' },
      columns: ['process_label', 'record_id', 'status', 'current_step_label', 'updated_at'],
      filter: [{ field: 'submitter_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 25 },
    },
    completed: {
      type: 'grid',
      name: 'completed',
      label: 'Completed',
      data: { provider: 'object', object: 'sys_approval_request' },
      columns: ['process_label', 'record_id', 'status', 'submitter_id', 'completed_at'],
      // Every terminal state, `cancelled` included (#13568) — a platform-voided
      // request is kept as audit evidence, and a terminal state absent from the
      // only curated terminal view is evidence nobody can find.
      filter: [{ field: 'status', operator: 'in', value: ['approved', 'rejected', 'recalled', 'cancelled'] }],
      sort: [{ field: 'completed_at', order: 'desc' }],
      pagination: { pageSize: 25 },
    },
  },

  fields: {
    id: Field.text({ label: 'Request ID', required: true, readonly: true, group: 'System' }),

    // [ADR-0079] The title text the data API computes on read: the flow's
    // label, `process_label`, else the machine source `process_name` (required)
    // where no label is stored — the text the title ladder draws from
    // `nameField` above, on every row the engine writes (a writer stores a
    // label or null, never a blank). A formula has no stored column. It names
    // no subject record, as the title does not.
    //
    // It is no longer the title pointer (the approvals get serves no formula
    // value), and it stays declared because stored activity rows name it: the
    // activity mirror records the title field each row's summary and record
    // label were composed from (`text_sources`, plugin-audit), and the read
    // side serves those texts only while every field they name is one the
    // reader is served. Retiring the field would withhold the text of every
    // activity row written while it was the title.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`record.process_label != null ? record.process_label : record.process_name`,
      description: 'Record title: the label of the flow that opened this request, else its source (computed on read)',
      group: 'Target',
    }),

    // [#10101, the cloud#1395 Option A ruling] The SUBJECT record's
    // organization, with the acting context as fallback — resolved by the
    // SHARED platform-row resolver (`resolveRecordOrganizationField`,
    // `@objectstack/metadata-core`) in `openNodeRequest`, the row's only
    // writer. The same `requestOrg` stamps `sys_approval_action` and the
    // `sys_approval_approver` index, so all three move together.
    //
    // Why subject-first: an approval request is read through the organization
    // wall by the approvals inbox, and the acting context is NULL on every
    // schedule / time-relative / api triggered run (none carries a tenant, by
    // construction). Stamped from the actor alone — the pre-#10101 behaviour,
    // measured on cloud#1395 as 27 of 27 rows org-less on a walled HotCRM SaaS
    // boot — such a request LOCKED the record it was about while being
    // invisible in every inbox, its owner's included. Subject-first is also
    // what `sys_audit_log`'s writer already did (commit 1408fe385 honouring #8287's
    // ruling), so an approval row and an audit row about the same record now
    // land behind the same wall instead of two.
    //
    // The `sys_api_key` divergence is deliberate and preserved: its
    // `tenancy.organizationField: 'active_organization_id'` (stamp-only,
    // commit 7901b2dd2) wins limb 0 of the shared resolver, while the credential table
    // itself stays unwalled (`tenancy.enabled: false`) — who a row is ABOUT
    // and what an object is WALLED by remain different questions.
    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      group: 'System',
      // Reworded with the #10101 write-side fix (was "Tenant that owns this
      // approval request (propagated from submitter context)" — it claimed a
      // propagation that measurably did not happen, and said "Tenant" where
      // ADR-0120 §Terminology requires "organization"). Extracted into the
      // generated i18n bundles as `help`; the four locales regenerate in the
      // same pass.
      description: 'Organization of the record this request is about (falls back to the acting context when the record has none)',
    }),

    process_name: Field.text({
      label: 'Source',
      required: true,
      maxLength: 100,
      description: 'Where the request comes from: `flow:` followed by the name of the flow or, when that is not known, the ID of the node.',
      group: 'Target',
    }),

    // [ADR-0150 D8 row R7] The package that holds the flow `process_name`
    // names (`flow:NAME`), beside the name (ADR-0126 §4: two facts, two
    // columns). Stamped when the request opens, from its run's own slot
    // (#31696), and backfilled at boot on OPEN requests only (`pending`, and
    // `returned`, whose run waits in the revise window) from the flow's one
    // package holder (`stored-process-package-backfill.ts`); a decided
    // request stays as written. Empty for an environment-authored flow and
    // for a name no single package holds. The request's flow is read by it
    // (`ApprovalRuns.requestFlow`) once two packages hold the name. Width:
    // the package-id class (`sys_metadata.package_id`).
    process_package: Field.text({
      label: 'Source Package',
      required: false,
      readonly: true,
      maxLength: 255,
      description: 'The app the flow that opened this request comes from. Filled in by the platform; empty for flows created here.',
      group: 'Target',
    }),

    // The flow's authored label when the request was opened — a snapshot the
    // engine writes once, in `openNodeRequest`, from the label the flow engine
    // seeds as `$flowLabel` (`FlowSchema.label`, required). A rename of the flow
    // later does not rewrite it: the row records what the approver was asked
    // under. An empty or absent authored label falls through to the humanized
    // machine name (`display-labels.ts`, the chain the approvals door serves).
    // Rows opened before this column are filled by the boot backfill
    // (`display-label-backfill.ts`) by the same chain.
    process_label: Field.text({
      label: 'Flow',
      required: false,
      maxLength: 255,
      readonly: true,
      description: 'Label of the flow that opened this request, as it stood when the request was opened',
      group: 'Target',
    }),

    object_name: Field.text({
      label: 'Object',
      required: true,
      maxLength: 100,
      group: 'Target',
    }),

    record_id: Field.text({
      label: 'Record',
      required: true,
      maxLength: 100,
      // [#11386] The id half of this object's pointer pair (ADR-0052 §5),
      // adopting the #11339 carrier. VERIFIED for THIS object: the pair is not
      // decoration but the key the approval machinery QUERIES ON —
      // `approval-service.ts` finds a record's pending request with
      // `where: { object_name, record_id, status: 'pending' }`, and
      // `lifecycle-hooks.ts` holds the record LOCK on the same pair
      // (single-record and `$in` batch forms). `submit()` writes it from
      // `input.object` / `input.recordId`, so a stored value is always a
      // record id of the object the sibling names.
      //
      // Consequence of declaring, sharper here than elsewhere: a seeded
      // request whose `record_id` stayed a verbatim natural key locked
      // NOTHING and appeared under no record — it looked like a pending
      // approval while being invisible to both queries that give the row its
      // meaning. That is now a loud seed-time refusal. Both halves are
      // `required: true`, so the un-addressable case (id half authored, type
      // half empty) is already unreachable on this object.
      group: 'Target',
      //
      // ⚠️ ORDERING CONSTRAINT — this id half is `required: true`, and that
      // makes it ORDER-DEPENDENT in seeds even though a pointer pair
      // contributes no static ordering edge (commit 1cba33f16, measured against the real
      // engine in `packages/objectql/src/engine-seed-required-deferral.test.ts`):
      // the seed loader defers an unresolvable reference by DELETING the column
      // from the pass-1 insert, required-validation rejects that row, and pass 2
      // is then left with no row to back-fill. So the pass-2 healing that makes
      // an OPTIONAL id half order-independent (`sys_audit_log`) does not reach
      // this one. ⇒ SEED THE TARGET DATASET FIRST. The failure if you do not is
      // loud in three places — a write error naming this column, a
      // dropped-deferral error, and `success: false` — and since commit 1cba33f16 the
      // loader also WARNS at load time, before the engine rejects the row.
      referenceVia: 'object_name',
      // A `cancelled` request whose `cancel_reason` is `record_deleted` names a
      // record the platform deleted: a renderer draws that option's label, not a link.
      referenceDeletedWhen: { field: 'cancel_reason', value: 'record_deleted' },
    }),

    submitter_id: Field.lookup('sys_user', {
      label: 'Submitter',
      required: false,
      group: 'Target',
    }),

    submitter_comment: Field.textarea({
      label: 'Submitter Comment',
      required: false,
      group: 'Target',
    }),

    status: Field.select(
      // Derived from the contract, not re-typed (#3786). `APPROVAL_STATUSES` is
      // where the list and the reason for each entry live; `ApprovalStatus` is
      // derived from it, so this column and the contract cannot disagree. The
      // authored English label per entry lives beside it in
      // `APPROVAL_STATUS_LABELS` (#8543) — mapped here, never re-typed, so the
      // `en` bundle regenerates from the contract's own text.
      APPROVAL_STATUSES.map((value) => ({
        value,
        label: APPROVAL_STATUS_LABELS[value],
        ...(APPROVAL_STATUS_COLORS[value] ? { color: APPROVAL_STATUS_COLORS[value] } : {}),
      })),
      {
        label: 'Status',
        required: true,
        defaultValue: 'pending',
        description: 'Lifecycle state of the request',
        group: 'State',
      },
    ),

    // [#13568] Why a `cancelled` request was cancelled — the machine-readable
    // half of the maintainer's 2026-08-31 ruling ("状态转 cancelled + 机器可读
    // 原因"). Derived from `APPROVAL_CANCEL_REASONS`, never re-typed, on the
    // same #3786 rule the `status` column above follows.
    //
    // On the ROW rather than on the `sys_approval_action` audit entry, because
    // the readers are the inbox and the tombstone presentation, which page the
    // request table: making them join the append-only action log to learn why a
    // row they already hold is cancelled buys nothing and would make the reason
    // unavailable to a plain list view. The action row still records the event
    // (`action: 'cancel'`); this column records the STATE.
    //
    // Null on every non-cancelled row, and on rows written before the column
    // existed — "not recorded", never "cancelled for no reason".
    cancel_reason: Field.select(
      APPROVAL_CANCEL_REASONS.map((value) => ({ value, label: APPROVAL_CANCEL_REASON_LABELS[value] })),
      {
        label: 'Cancellation Reason',
        required: false,
        description: 'Why the platform voided this request (set only when the status is cancelled)',
        group: 'State',
      },
    ),

    current_step: Field.text({
      label: 'Current Step',
      required: false,
      maxLength: 100,
      description: 'Machine name of the step awaiting approval',
      group: 'State',
    }),

    // The Approval node's authored label (`FlowNodeSchema.label`, required),
    // written with `current_step` when the request opens. The engine's fact at
    // that moment: the console shows it as stored and never reads the flow to
    // re-derive it. Same chain and same boot backfill as `process_label`.
    current_step_label: Field.text({
      label: 'Approval Step',
      required: false,
      maxLength: 255,
      readonly: true,
      description: 'Label of the step awaiting approval, as it stood when the request reached it',
      group: 'State',
    }),

    current_step_index: Field.number({
      label: 'Current Step Index',
      required: false,
      defaultValue: 0,
      group: 'State',
    }),

    pending_approvers: Field.textarea({
      label: 'Pending Approvers',
      required: false,
      description: 'Comma-separated user ids who can act on the current step',
      group: 'State',
    }),

    // Whom a pending request waits on, for display: one label per slot of
    // `pending_approvers`, in slate order, joined with ", ". The engine writes
    // it on every write that sets the slate (open, a partial tally, reassign,
    // SLA reassign) and clears it with the slate on every terminal write, so it
    // never outlives the slate it describes. A slot that names a person (a user
    // id, or an email an account carries) is labelled with that account's name
    // by `resolveUserNames`, the resolver the approvals door serves
    // `pending_approver_names` with; any other slot (a `position:` / `team:`
    // literal, an address no account answers to) shows as its stored address.
    //
    // A snapshot, not a live read: a user renamed while the request is pending
    // keeps the old name here until the slate is next written. Display only —
    // no decision, filter or index reads it; `pending_approvers` stays the
    // authority. Null on a non-pending row, and while a person slot's name
    // could not be read (never a raw address in its place); the boot backfill
    // (`display-label-backfill.ts`) fills pending rows written before this
    // column, and retries a failed read.
    pending_approver_labels: Field.textarea({
      label: 'Waiting On',
      required: false,
      readonly: true,
      description: 'Who the request is waiting on: the name of each pending approver, or the slot address when it names no person',
      group: 'State',
    }),

    // The module docstring above used to justify this column with "used by
    // notifications so they can render before the record is locked or
    // changed". That consumer does not exist, and the claim was cited as the
    // reason the column holds a FULL row before anyone checked it. Measured
    // against every `this.notify(...)` call site in `approval-service.ts` —
    // all 12 of them: each passes `{ title, message, actionUrl }` (two also
    // `actions`), built from `object_name` / `record_id` and the caller's
    // comment. None reads this column or the parsed `payload`. The real
    // readers are the serve path (`rowFromRequest` -> `payload`, redacted per
    // reader), the decide-time approver re-resolution and the org backfill,
    // both under SYSTEM_CTX, and the free-text predicate.
    //
    // [ADR-0019 R3, #40399] The `description` says what the snapshot is: the
    // run's own copy of the record, taken when the run started and the same on
    // every request of the run. "At submission time" read as the moment THIS
    // request opened, which at a later step or a later round it is not; the
    // record as a request opened is `prior_values_json`'s opening reading.
    // The column is written once per request from `$record` and never
    // rewritten at a later round.
    payload_json: Field.textarea({
      label: 'Snapshot',
      required: false,
      description: 'Record snapshot taken when the run started: the run\'s own copy, the same on every request of the run',
      group: 'State',
    }),

    // [ADR-0019 R3 / R8, #40399] What the request holds of the record beside
    // the snapshot, as one JSON value: `prior_values`, the values the fields
    // the run's triggering update changed held before that update (null when
    // the run was not started by an update of this record: holding none is a
    // recorded fact, apart from an empty set), with the names of those first
    // read at a send-back; `opening_reading`, the stored
    // record as this request opened, kept on every request; and
    // `send_back_reading`, the record as the request was sent back, once it
    // is. Engine-written; null on a request opened before requests recorded
    // them. It holds the subject record's field values, so it is served as
    // `payload_json` is: redacted per reader on the approvals door and on the
    // generic data door (`payload-redaction.ts`). Not in `searchableFields`.
    prior_values_json: Field.textarea({
      label: 'Prior Values',
      required: false,
      readonly: true,
      description: 'The values the fields the approval concerns held before the update that started it, the record as this request opened, and the record as it was sent back',
      group: 'State',
    }),

    // ── ADR-0019: approval-as-flow-node correlation ──────────────────
    // When a request is opened by an Approval *node* (rather than a standalone
    // process), these tie it back to the suspended flow run so a decision can
    // resume it. Null for legacy process-driven requests.
    flow_run_id: Field.text({
      label: 'Flow Run',
      required: false,
      maxLength: 100,
      readonly: true,
      description: 'Suspended automation run id this request gates. The decision resumes it.',
      group: 'State',
    }),

    flow_node_id: Field.text({
      label: 'Flow Node',
      required: false,
      maxLength: 100,
      readonly: true,
      description: 'Approval node id within the flow that opened this request.',
      group: 'State',
    }),

    // [ADR-0162 Execution item 7] The request's approval: the root run of the
    // run that opened it, the run its tree of runs (a `subflow` body, a `map`
    // item, at any depth) was started on, as the automation service hands it.
    // In columns of their own, not the config snapshot, so the store can be
    // asked for every request of one approval. Engine-written at open and
    // never re-derived; null on a request opened before requests recorded
    // their root run, and on a process-driven request.
    root_run_id: Field.text({
      label: 'Root Run',
      required: false,
      maxLength: 100,
      readonly: true,
      description: 'Automation run the approval this request belongs to was started on.',
      group: 'State',
    }),

    root_run_started_at: Field.datetime({
      label: 'Root Run Started At',
      required: false,
      readonly: true,
      description: 'When the run the approval this request belongs to was started on began.',
      group: 'State',
    }),

    // [ADR-0162 Execution item 7] The run that carries this request's record:
    // the highest run, from the one that opened the request up, over which the
    // record does not change. The root run, or the `map` item run whose item
    // is this record; a `subflow` child inherits its parent's. One approval
    // can carry a record per `map` item, and this column tells them apart,
    // where `root_run_id` cannot. Engine-written at open and never re-derived;
    // null where `root_run_id` is.
    record_run_id: Field.text({
      label: 'Record Run',
      required: false,
      maxLength: 100,
      readonly: true,
      description: 'Automation run that carries the record this request is on.',
      group: 'State',
    }),

    // [ADR-0162 Execution item 7] The nodes that stand between two steps of the
    // request's approval: a JSON list of `{ flow, node }`, the flow by the key
    // the engine files it under. The check when an approval opens works the set
    // out at the approval's first request and stamps it on every request of
    // the approval as it opens, so that a stop or a pause of the run can later
    // be placed against it (ADR-0162 item 8). Engine-written at open and never
    // re-derived; null on a request of an approval no step of which can act on
    // an object that declares `closedStates`, and on one the plugin could not
    // place.
    between_steps_json: Field.textarea({
      label: 'Between Steps',
      required: false,
      readonly: true,
      description: 'Flow nodes that stand between two steps of the approval this request belongs to.',
      group: 'State',
    }),

    // [ADR-0162 D5, Execution item 8] The mark: when the request was decided,
    // while what follows that decision has not been judged yet. Set in the
    // update that records an approve or a reject on a request of an approval
    // the check stamped (`between_steps_json`), and cleared when the plugin
    // has judged the approval: finished, abandoned, or moved on to its next
    // request on the record. The store filters on it, oldest first, so that
    // whatever no door judged can be found; null on every other request.
    unjudged_since: Field.datetime({
      label: 'Unjudged Since',
      required: false,
      readonly: true,
      description: 'When this request was decided, while what follows the decision has not been judged yet.',
      group: 'State',
    }),

    // [#47919] The request waits for an answer of its submitter: when an
    // approver last asked for more information. Set by `requestInfo`; cleared by
    // the submitter's next comment and by every claim that ends the request
    // (`claimTransition`). A later question sets it again. Written by the
    // service alone, and read by the submitter's Home.
    info_requested_at: Field.datetime({
      label: 'Information Requested At',
      required: false,
      readonly: true,
      description: 'When an approver asked the submitter for more information that has not been answered yet.',
      group: 'State',
    }),

    // [#43129] The mark of a resubmit: set by the claim it takes on the
    // returned request, and cleared once the run has gone on, or did not.
    // While it stands, and for ten minutes at most, the request refuses a
    // second resubmit and a recall (`approval-service/resubmit-mark.ts`).
    // Null on every other request.
    resubmitting_since: Field.datetime({
      label: 'Resubmitting Since',
      required: false,
      readonly: true,
      description: 'When the submitter sent this returned request back into review, while the next round has not opened yet.',
      group: 'State',
    }),

    node_config_json: Field.textarea({
      label: 'Node Config',
      required: false,
      readonly: true,
      description: 'Snapshot of the Approval node config (approvers/behavior) for node-driven requests.',
      group: 'State',
    }),

    completed_at: Field.datetime({
      label: 'Completed At',
      required: false,
      group: 'State',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({ label: 'Updated At', required: false, group: 'System' }),
  },

  // [#22211 ruling A] The per-caller `viewer` block (#3310), declared as a read
  // attachment: `ApprovalService.attachViewers` computes it from the CALLER's
  // identity and sets it on every row `listRequests` / `getRequest` serve. It
  // is not a field — no column, and never stored — so the rows the data engine
  // itself returns (the generic data door, a record-change flow's `record`, a
  // flow action's subject load) never carry it.
  //
  // Two readers hold this declaration to the truth:
  //  - the shared build validator judges the `visible` predicates below
  //    against it: `record.viewer` resolves, and `record.viewer.<leaf>` only
  //    to a leaf declared here (`sys-approval-request-attached-on-read.test.ts`);
  //  - the conformance test pins that the keys `attachViewers` emits, and the
  //    runtime type of each value, equal this block, for every caller shape it
  //    serves (`sys-approval-request-viewer.conformance.test.ts`). A leaf added
  //    to the service without this block, or here without the service, is red.
  //
  // [Maintainer ruling 2026-11-17, option B] `can_override_approve` is
  // `can_override` minus an approval of the viewer's own request, which the
  // override never grants: the Approve action reads it, the other override
  // levers keep reading `can_override`.
  //
  // [Maintainer ruling 7722908200, 「D 服务端给出「不能转给谁」」]
  // `reassign_refused_user_id` is the user id the reassign door refuses as
  // the viewer's reassign target, or null when it refuses no one by that rule
  // (`reassignRefusedUserIdOf`). `reassign_refused_user_ids` is every person
  // the door refuses for the viewer: that one, and the people already on the
  // pending slate (`reassignRefusedUserIdsOf`). The Reassign action's picker
  // filters on the list.
  //
  // [#42272] `can_send_back` is `can_act` on a step whose flow the send-back
  // door accepts (`assertReviseEdge`: a `revise` out-edge into an
  // `approval_revise` node), asked of that check itself
  // (`approval-service/send-back-offer.ts`): the Send back action reads it.
  //
  // [#46496] `can_recall_as_editor` is true on a pending request whose step
  // says `recallBy: 'record_editors'`, for a person who did not submit it and
  // may edit its record: the recall door's own question
  // (`approval-service/record-editor-recall.ts`). The Recall action reads it.
  attachedOnRead: {
    viewer: {
      can_act: 'boolean', can_send_back: 'boolean', can_override: 'boolean', can_override_approve: 'boolean', is_submitter: 'boolean',
      reassign_refused_user_id: 'text', reassign_refused_user_ids: 'tags', superseded: 'boolean',
      can_recall_as_editor: 'boolean',
    },
  },

  indexes: [
    // Look up "is there a pending request for this record?" — common
    // guard on submit and on edit-while-locked checks.
    { fields: ['object_name', 'record_id'] },
    { fields: ['status', 'object_name'] },
    // Status-windowed listings (escalation sweep, "All" tab ordering).
    // "My approvals" matching no longer scans this table: the service keeps
    // a normalized per-approver index in `sys_approval_approver` (#1745) and
    // resolves approver filters there; `pending_approvers` stays the
    // human-readable CSV source of truth only.
    { fields: ['status', 'updated_at'] },
    { fields: ['submitter_id', 'status'] },
    // [ADR-0162 Execution item 7] Every request of one approval, and of one
    // approval on one record.
    { fields: ['root_run_id', 'object_name', 'record_id'] },
    // Every request on the record one run carries.
    { fields: ['record_run_id'] },
    // [ADR-0162 Execution item 8] The decided requests whose approval is not judged yet, oldest first.
    { fields: ['unjudged_since'] },
    // [#41042] The newest request on one run: `assertLatestForRun` and the
    // served `viewer.superseded` read it per run (`approval-service/superseded.ts`).
    { fields: ['flow_run_id', 'created_at'] },
  ],

  // Server-declared decision actions (objectui#2678 P2-4). The console's
  // generic action runtime renders and executes these wherever this object is
  // surfaced — the approvals inbox included — so new decision capabilities
  // (and their params) ship as metadata, not as hand-written buttons. Each
  // targets the existing approvals REST route; `{id}` resolves from the row
  // and `actorId` defaults to the caller server-side. The service remains the
  // authority on who may act; `visible` gates on the server-computed
  // per-viewer block (#3310): approver actions on `record.viewer.can_act`
  // (the caller is a current pending approver — same check the service
  // authorizes a decision with, so position/team approvers resolve correctly),
  // submitter actions on `record.viewer.is_submitter`. The four levers the
  // #3424 override covers (approve/reject/reassign, and recall since #12716)
  // additionally OR in `record.viewer.can_override`
  // so a platform/tenant admin can rescue a request routed to an
  // unstaffed position — otherwise undecidable, locking the record forever — by
  // approving, rejecting, reassigning it to a real approver, or recalling it
  // (the lever that releases the record without recording a decision nobody
  // made). Approve's override arm reads `record.viewer.can_override_approve`
  // instead: the same flag minus an approval of the viewer's own request, which
  // the override never grants (maintainer ruling 2026-11-17, option B), so a
  // submitter who is also an administrator is not offered an Approve the
  // server refuses. `viewer` is
  // attached by getRequest/listRequests; where it is absent the predicate fails
  // closed. Its leaves are declared under `attachedOnRead` above, which is what
  // the build validator judges these predicates against.
  //
  // Every predicate below is guarded for the SPARSE action face (#8990). This
  // binding is a list row or a record read carrying only what the caller
  // projected, and CEL aborts the whole expression at key resolution — so the
  // unguarded `record.viewer.can_act` faulted (`No such key: viewer`) on any
  // row without the block, and the button silently vanished, indistinguishable
  // from "the gate said no". `materializeDeclaredFields`'s doc comment in
  // `@objectstack/objectql` is the canonical statement of the guard rule; this
  // file follows it and does not restate it.
  //
  // `viewer` is a NESTED block, which needs one measurement the canonical rule
  // does not spell out. Measured against the `@objectstack/formula` CEL engine:
  // `has(record.viewer) && record.viewer != null && record.viewer.can_act`
  // still FAULTS on `{viewer: {}}` (`No such key: can_act`) and on
  // `{viewer: {can_act: null}}` (`Logical operator requires bool operands`).
  // Guarding the LEAF instead — `has(record.viewer) &&
  // has(record.viewer.can_act) && record.viewer.can_act == true` — is total
  // over every binding AND subsumes the parent `!= null` half, because `has()`
  // on a path whose parent is null answers `false` rather than faulting. So the
  // leaf `has()` plus the `== true` comparison is the MINIMAL safe form here,
  // not a longer one: `== true` is load-bearing (a bare truthy read of a null
  // leaf faults the logical operator), the parent `!= null` is not.
  //
  // [#32442, ruling A] The four approver decisions — approve, reject, reassign,
  // send back — are exposed to AI (`ai.exposed`, ADR-0011), so an agent can
  // decide for the approver it acts for over MCP `run_action`. Nothing here
  // decides WHO may: each is a same-origin `type: 'api'` action, so the action
  // door forwards the call to its approvals route under the caller's own
  // identity, and `ApprovalService` admits only a current approver of the
  // request (and, for approve/reject/reassign, the override holder) — the
  // gate the console's buttons reach.
  // `visible` is not that gate and the door does not read it. Each declares
  // `requiresConfirmation: true`, ADR-0011's bucket C for a consequential,
  // bounded act (`sys_user.ban_user` is the precedent), so `run_action`
  // refuses until the call carries the confirmation.
  //
  // [#32993] The submitter's side of the same process: recall and resubmit
  // are exposed the same way, so the submitter's agent can withdraw a request
  // to fix the record and send a returned one back into review. Same door,
  // same gate: `ApprovalService.recall` admits the submitter (and, on a
  // pending request, the override holder) and refuses anyone else with
  // `approval_recall_not_submitter`; `ApprovalService.resubmit` admits the
  // submitter alone. Remind, request-info and the thread reply stay unexposed.
  actions: [
    {
      name: 'approval_approve',
      label: 'Approve',
      // The param dialog's subtitle, phrased as the decision question the way
      // `approval_reject` below is (top-level `description`, never
      // `ai.description`). Whether one approval completes the step depends on
      // the step's behavior (first response, unanimous, quorum, per group),
      // hence "once this step has the approvals it requires".
      description:
        'Approve this request? Your approval is recorded, and the request moves on once this step has the approvals it requires.',
      icon: 'check-circle',
      // Primary decision — the console renders this filled/highlighted so it
      // stands out from the secondary levers in the drawer's action bar,
      // matching the mobile card hierarchy (objectui#2762 P1-5).
      variant: 'primary',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/approve',
      params: [
        { name: 'comment', label: 'Comment', type: 'textarea', required: false },
        // Decision attachments (#3266). The console renders `type:'file'` params
        // through the shared upload widget and POSTs the resolved `attachments:
        // string[]`; the decision route persists them on `sys_approval_action`.
        { name: 'attachments', label: 'Attachments', type: 'file', multiple: true, required: false },
      ],
      // The override arm reads `can_override_approve`, not `can_override`: the
      // override never approves a request its actor submitted (maintainer
      // ruling 2026-11-17, option B), and the flag is `can_override` minus
      // exactly that. The slot holder's arm is unchanged.
      visible:
        'has(record.viewer) && has(record.viewer.can_act) && record.viewer.can_act == true' +
        ' || has(record.viewer) && has(record.viewer.can_override_approve) && record.viewer.can_override_approve == true',
      locations: ['record_section', 'record_row'],
      // Names what was approved, in the inbox's inline Approve wording. The
      // decide route answers `ApprovalDecisionResult`, whose `request` is the
      // read-back row with its display enrichment, so `record_title` is the
      // same title the inbox row shows (the target record's display field,
      // else its payload snapshot). `{{ result.* }}` is the success copy's
      // declared scope on a `type: 'api'` action: the route's own response.
      // Every action below names the request the same way: each of their
      // routes answers `{ request, … }` with that same read-back row.
      successMessage: 'Approved "{{ result.request.record_title }}"',
      refreshAfter: true,
      // [#32442, ruling A] Exposed to AI for the request's current approvers.
      // See the note above the actions array.
      ai: {
        exposed: true,
        description:
          'Approve a pending approval request (the record: a sys_approval_request id) on behalf of the user, with an optional comment. Only a current approver of the request, or an administrator who may override a stuck request they did not submit, may approve it; anyone else is refused and the request stays pending. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'approval_reject',
      label: 'Reject',
      // The confirm question lives HERE, not in `confirmText`: this action
      // collects params, so the console would otherwise chain a confirm dialog
      // and then the param dialog for one decision — and the first one already
      // reads as "the action ran" (#7278, maintainer ruling 2026-08-10). The
      // param dialog renders this as its description, and nothing is POSTed
      // until its own Confirm: one condition, one wording, one dialog.
      // NB: the top-level action `description` (#7367), never `ai.description`
      // — that one is the LLM-facing tool contract and is not shown to anyone.
      description: 'Reject this request? A rejection is final for every approver.',
      icon: 'x-circle',
      // Destructive decision — rendered in the console's danger styling so it
      // reads as the irreversible action it is (objectui#2762 P1-5).
      variant: 'danger',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/reject',
      // A reject through `approval_reject` always carries its reason
      // (maintainer requirement on the record page's Reject). `required: true`
      // is enforced by the declared param contract (ADR-0104 D2,
      // `validateActionParams`), which counts a blank or whitespace-only
      // string as missing: the action door, MCP `run_action` and the console's
      // param dialog all refuse a reject without one, before the target route
      // is called. The target route judges it again: `ApprovalService.decide()`
      // refuses a reject without a non-blank string reason, so a caller that
      // skips this action is held to the same rule.
      params: [
        { name: 'comment', label: 'Comment', type: 'textarea', required: true },
        { name: 'attachments', label: 'Attachments', type: 'file', multiple: true, required: false },
      ],
      visible:
        'has(record.viewer) && has(record.viewer.can_act) && record.viewer.can_act == true' +
        ' || has(record.viewer) && has(record.viewer.can_override) && record.viewer.can_override == true',
      locations: ['record_section', 'record_row'],
      successMessage: 'Rejected "{{ result.request.record_title }}"',
      refreshAfter: true,
      ai: {
        exposed: true,
        description:
          'Reject a pending approval request (the record: a sys_approval_request id) on behalf of the user. The param comment, the reason for the rejection, is required: a call without one, or with a blank one, is refused. A rejection is final for every approver. Only a current approver of the request, or an administrator who may override a stuck request, may decide it; anyone else is refused. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'approval_reassign',
      label: 'Reassign',
      icon: 'arrow-right-left',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/reassign',
      params: [
        // Field-backed on `submitter_id` (the object's only `sys_user` lookup):
        // the console resolves its lookup config (`reference_to: sys_user`) so the
        // dialog renders a real user picker, while `name: 'to'` overrides the
        // request-body key to the `to` the reassign route expects. This is a
        // config-borrow, not a submitter pre-fill (`defaultFromRow` stays off).
        //
        // [Maintainer ruling 7722908200, 「D 服务端给出「不能转给谁」」] The
        // picker never offers a person the door refuses: the row serves their
        // user ids as `viewer.reassign_refused_user_ids` (the people already
        // pending on the request, and the submitter when the step sets
        // `excludeSubmitter` or when the viewer may reassign only through the
        // administrator override), and the dialog opened on the row puts the
        // list in place of the `$record` value. Someone the door accepts is
        // not on it, and an empty list leaves the entry out.
        {
          field: 'submitter_id',
          name: 'to',
          label: 'New approver',
          required: true,
          helpText: 'User to hand this step to',
          lookupFilters: [
            { field: 'id', operator: 'notIn', value: { $record: 'viewer.reassign_refused_user_ids' } },
          ],
        },
        { name: 'comment', label: 'Comment', type: 'textarea', required: false },
        // [#48274] Which hand-over the page showed the person, filled in by the
        // Console and never asked for in the dialog. The action door admits
        // declared params alone, so they are declared; the reassign route
        // judges them (`approval-service/stated-hand-over.ts`).
        { name: 'handOver', label: 'Hand-over shown', type: 'text', required: false, visible: 'false' },
        { name: 'seenApprovers', label: 'Approvers shown', type: 'tags', required: false, visible: 'false' },
      ],
      visible:
        'has(record.viewer) && has(record.viewer.can_act) && record.viewer.can_act == true' +
        ' || has(record.viewer) && has(record.viewer.can_override) && record.viewer.can_override == true',
      locations: ['record_section'],
      successMessage: 'Reassigned "{{ result.request.record_title }}"',
      refreshAfter: true,
      ai: {
        exposed: true,
        description:
          'Hand the user\'s pending step on an approval request (the record: a sys_approval_request id) to another person (param: to, that person\'s user id), with an optional comment. Only a current approver of the request, or an administrator who may override a stuck request, may reassign it. Ask the human to confirm before calling.',
        requiresConfirmation: true,
        paramHints: {
          to: { description: 'The user id of the person who takes over this approval step.' },
          handOver: {
            description: 'Which places are handed over: own_place for the place the user holds as an approver, whole_request for every place still waiting, which only an administrator who holds none may do. Refused when the approvers of the request no longer fit it.',
            enum: ['own_place', 'whole_request'],
          },
          seenApprovers: { description: 'Only with handOver whole_request: the pending_approvers of the request as last read. Refused when they have changed since.' },
        },
      },
    },

    // ── Approver secondary decisions ────────────────────────────────
    // Send back for revision / request more info (ADR-0044). Both are approver
    // actions, so `visible` gates on `record.viewer.can_act` (a current pending
    // approver) — same as approve/reject. The service stays the authority.
    //
    // [#42272] Send back reads `record.viewer.can_send_back` instead: `can_act`
    // AND the request's step has a revise window the door accepts. A `revise`
    // edge is optional, so on an approve / reject flow the button is hidden
    // rather than offered and refused. Guarded leaf-first like every viewer
    // predicate: an absent leaf (a server that predates it) hides the button.
    {
      name: 'approval_send_back',
      label: 'Send back',
      icon: 'corner-up-left',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/revise',
      params: [
        { name: 'comment', label: 'Reason', type: 'textarea', required: false },
      ],
      visible: 'has(record.viewer) && has(record.viewer.can_send_back) && record.viewer.can_send_back == true',
      locations: ['record_section'],
      successMessage: 'Sent "{{ result.request.record_title }}" back for revision',
      refreshAfter: true,
      ai: {
        exposed: true,
        description:
          'Send a pending approval request (the record: a sys_approval_request id) back to its submitter for revision, with an optional reason. Only a current approver of the request may send it back. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'approval_request_info',
      label: 'Request info',
      icon: 'help-circle',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/request-info',
      params: [
        { name: 'comment', label: 'What do you need?', type: 'textarea', required: true },
      ],
      visible: 'has(record.viewer) && has(record.viewer.can_act) && record.viewer.can_act == true',
      locations: ['record_section'],
      successMessage: 'Information requested on "{{ result.request.record_title }}"',
      refreshAfter: true,
    },

    // ── Submitter continuity actions ────────────────────────────────
    // Remind / recall (pending) and resubmit / recall (returned). These are the
    // submitter's own levers, so `visible` gates on `record.viewer.is_submitter`
    // (server-computed on the current viewer). The service re-checks ownership;
    // the predicate keeps a plain non-submitter from ever seeing a button they
    // cannot use.
    //
    // `recall` is the one exception, and it is not a widening: it ALSO ORs in
    // the #3424 admin override (#12716), because an override admin is a caller
    // `ApprovalService.recall` already authorises. Remind and resubmit keep no
    // override arm.
    {
      name: 'approval_remind',
      label: 'Send reminder',
      icon: 'bell-ring',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/remind',
      params: [
        { name: 'comment', label: 'Note', type: 'textarea', required: false },
      ],
      // [#42901] Not while the slate names no person: `ApprovalNotifier.notify`
      // drops every `type:value` slot, so a reminder on an empty slate, or on
      // one of unstaffed positions alone, reaches no one. A row served without
      // the slate keeps the button: it says nothing about who is on it.
      visible:
        'has(record.status) && record.status == "pending" && has(record.viewer) && has(record.viewer.is_submitter) && record.viewer.is_submitter == true' +
        ' && !(has(record.pending_approvers) && record.pending_approvers != null && !record.pending_approvers.exists(slot, !slot.contains(":")))',
      locations: ['record_section'],
      successMessage: 'Reminder sent for "{{ result.request.record_title }}"',
      refreshAfter: true,
    },
    {
      name: 'approval_recall',
      label: 'Recall',
      // Confirm question as the param dialog's description, not `confirmText`
      // — same one-decision-one-dialog rule as `approval_reject` above (#7278).
      description:
        'Recall this request? Approvers can no longer act on it and the record is unlocked. The record may go back to the values it had before the request.',
      icon: 'undo-2',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/recall',
      params: [
        { name: 'comment', label: 'Comment', type: 'textarea', required: false },
      ],
      // Recall applies while the request is live for the submitter — pending
      // (withdraw) or returned (abandon the revision instead of resubmitting).
      //
      // The second arm is the #3424 admin override, spelled byte-identically to
      // reject's and reassign's above (#12716); approve's reads
      // `can_override_approve` instead. `ApprovalService.recall`
      // has admitted the override caller since #3424 — `isOverrideActor`'s own
      // doc block names recall as one of the four levers — so until this arm
      // landed, recall was the one authorised capability with no button: an
      // admin could approve or reject their way out of a stuck request (writing
      // a decision that did not happen) or reassign it, but could not withdraw.
      //
      // The override arm carries no status test of its own, on purpose, because
      // it does not need one and the siblings do not have one either: the flag
      // is already status-scoped where it is COMPUTED. `attachViewers` in
      // `approval-service.ts` sets
      // `can_override: row.status === 'pending' && isOverrideActor(...)` —
      // ANDed — so `record.viewer.can_override` can never be true off `pending`,
      // and this arm is pending-only in effect however CEL groups the
      // expression. Pinned in both directions in
      // `action-predicate-sparse-face.test.ts`, with the flag's own scoping
      // pinned against the real service in `approval-revise.test.ts`.
      //
      // [#41042] A returned request is recallable only while no later request
      // on its run supersedes it (the door's `assertLatestForRun`), so the
      // submitter arm reads the served `viewer.superseded`. An absent leaf (a
      // server that predates it) keeps the button; the door still refuses.
      //
      // [#46496] The third arm is the colleague who may edit the record, where
      // the step lets them. As with the override, the flag is pending-only
      // where it is computed.
      visible:
        'has(record.status) && (record.status == "pending" || record.status == "returned")' +
        ' && has(record.viewer) && has(record.viewer.is_submitter) && record.viewer.is_submitter == true' +
        ' && !(record.status == "returned" && has(record.viewer.superseded) && record.viewer.superseded == true)' +
        ' || has(record.viewer) && has(record.viewer.can_override) && record.viewer.can_override == true' +
        ' || has(record.viewer) && has(record.viewer.can_recall_as_editor) && record.viewer.can_recall_as_editor == true',
      locations: ['record_section'],
      successMessage: 'Recalled "{{ result.request.record_title }}"',
      refreshAfter: true,
      // [#32993] Exposed to AI for the request's submitter. See the note above
      // the actions array. The tool description is its own text, never the
      // dialog question in `description`. [#46717] What becomes of the record
      // stands within the first 300 characters: MCP `list_actions` stops a
      // platform text there.
      ai: {
        exposed: true,
        description:
          'Withdraw an approval request (the record: a sys_approval_request id) that the user submitted, with an optional comment, while it is pending or was sent back for revision. Approvers can no longer act on it; the record is unlocked for editing and may go back to the values it had before the request. A recalled request is closed, so sending the record for approval again goes through the app\'s own submit action. Only the submitter of the request, an administrator who may override a stuck pending request, or, where the approval step allows it and the request is pending, a person who may edit the record, may recall it; anyone else is refused. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'approval_resubmit',
      label: 'Resubmit',
      icon: 'refresh-cw',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/resubmit',
      params: [
        { name: 'comment', label: 'What changed?', type: 'textarea', required: false },
      ],
      // [#41042] Not on a returned request a later round supersedes: the door
      // refuses it (`assertLatestForRun`), read through `viewer.superseded`.
      visible:
        'has(record.status) && record.status == "returned" && has(record.viewer) && has(record.viewer.is_submitter) && record.viewer.is_submitter == true' +
        ' && !(has(record.viewer.superseded) && record.viewer.superseded == true)',
      locations: ['record_section'],
      successMessage: 'Resubmitted "{{ result.request.record_title }}"',
      refreshAfter: true,
      // [#32993] Exposed to AI for the request's submitter. See the note above
      // the actions array.
      ai: {
        exposed: true,
        description:
          'Send an approval request (the record: a sys_approval_request id) that an approver sent back for revision (status returned) into review again, after the user revised the record, with an optional note on what changed. It applies only to a returned request. Only the submitter of the request may resubmit it; anyone else is refused. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },

    // ── Thread reply ────────────────────────────────────────────────
    // A free-form reply on the request's thread, from either side of it. It
    // moves nothing: `ApprovalService.comment` stores one `sys_approval_action`
    // row with action `comment` (the comment, and any attachments) and
    // notifies the other side, and the request page's Timeline lists that row.
    //
    // `visible` is the route's own admission, spelled over the viewer block.
    // `ApprovalService.comment` loads the request with `loadPendingRow` (it
    // refuses any status but `pending`) and admits the submitter, or a caller
    // who takes one of the pending slots (`takenSlot` → `heldSlot`):
    //
    //   - the first arm is `can_act`, which `attachViewers` computes as
    //     `status === 'pending'` AND `heldSlot(...)` for the default actor — the
    //     slot test itself, so it is already pending-scoped;
    //   - the second arm is `is_submitter`, which `attachViewers` computes with
    //     NO status test, so this predicate adds the `pending` test the route's
    //     `loadPendingRow` applies.
    //
    // There is deliberately no `can_override` arm: the route has none. An
    // override admin who holds no slot and did not submit is refused with
    // FORBIDDEN, and a button for them would be a lever that fails on use.
    // The two admissions the predicate does not reach are both NARROWER, never
    // wider: a system context (the route lets it through; its viewer block is
    // all-false) and a caller naming another identity in `actorId` (this
    // action posts no actor, so the route acts as the caller).
    {
      name: 'approval_comment',
      label: 'Reply',
      icon: 'message-square',
      type: 'api',
      method: 'POST',
      target: '/api/v1/approvals/requests/{id}/comment',
      params: [
        { name: 'comment', label: 'Comment', type: 'textarea', required: true },
        // The same decision-attachment param approve/reject declare: the
        // console uploads through the shared widget and POSTs `attachments:
        // string[]`, which the comment route persists on the action row.
        { name: 'attachments', label: 'Attachments', type: 'file', multiple: true, required: false },
      ],
      visible:
        'has(record.viewer) && has(record.viewer.can_act) && record.viewer.can_act == true' +
        ' || has(record.status) && record.status == "pending"' +
        ' && has(record.viewer) && has(record.viewer.is_submitter) && record.viewer.is_submitter == true',
      locations: ['record_section'],
      successMessage: 'Reply posted on "{{ result.request.record_title }}"',
      refreshAfter: true,
    },
  ],

  enable: {
    // [ADR-0103] Engine-owned: the approval engine owns the request lifecycle
    // (SYSTEM_CTX); users act via domain actions (Submit/Approve/Recall), never
    // generic CRUD. Reads stay open, and serve each caller only the requests
    // the approvals door would (#22559, `request-read-gate.ts`).
    apiMethods: ['get', 'list'],
    // [#32442, ruling A] An approver's agent reads the requests waiting on
    // them with the MCP record tools (list, describe, query, get one,
    // aggregate), as the console's My Pending list does. Read only: every gate
    // above still decides the rows and their values (the caller's permissions,
    // `request-read-gate.ts`, the payload redaction), and no MCP write tool
    // opens this object; a decision goes through the decide actions, which
    // declare their own `ai.exposed`. `sys_approval_action` declares nothing:
    // an approver lists and decides without reading the decision trail.
    aiReadable: true,
  },
});
